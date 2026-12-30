// P4-AGG M4: signing in to a connector through the engine's own MCP sign-in, so the agents' sessions are signed in
// (docs/doperpowers/specs/2026-10-24-plugin-aggregator-design.md, Design "Signing in", "Which session"; Decision Log 12
// and 14; the spike, spikes/p4-aggregator/findings-m4.txt). An operation main owns: `connectors.signIn` answers a receipt
// at once and the steps arrive as `connectors.signInChanged`, because consent takes as long as the person takes and
// every call into the engine host must answer within the supervisor's 10 s.
//
//   starting         the receipt is issued; the session's status read first (a server it already has connected ends
//                    done at once, its message ALREADY_CONNECTED, no flow started: scalpel-2#3); MAWS's loopback listener (127.0.0.1, an ephemeral port, /callback) comes up
//                    and the engine is asked `mcp_authenticate` with it as the redirect URI (again, for up to CONFIG_MS,
//                    while it answers "Server not found" for a server added before its config poll read it)
//   waiting_browser  the engine answered an authorization URL; MAWS opens it in the system browser
//   waiting_callback the engine took MAWS's redirect ('custom'): the one request whose `state` is the engine's →
//                    submitting; any other request is answered 400 and the wait goes on; CALLBACK_MS → failed (timeout)
//   watching_status  the engine holds its own `localhost:<callbackPort>` listener ('localhost'), or the custom callback
//                    was accepted and a reconnect sent: the session's mcp_status is read every POLL_MS
//   submitting       `mcp_oauth_callback_url` with the callback URL; the engine does not reconnect a server whose
//                    callback came this way, so MAWS sends `mcp_reconnect` and watches (findings-m4 1)
//   done             connected in the signing session (`where: 'here'`), or, once the custom callback was accepted, the
//                    credential stored for every session started from now when this one does not report the server
//                    connected within SETTLE_MS (`'new_sessions'`: a server added after the session started is never in
//                    its mcp_status, findings-m4 5; Decision Log 14)
//   failed           with a reason: no_session, timeout, denied (the callback carried `error`), engine (its words),
//                    session_exited, other_entry (before anything else: the session's engine uses another entry of the
//                    name than the one asked for, by its files or by the server it holds, so it would sign that one in;
//                    ./sign-in-entry.ts, scalpel-2#1, fix-D#4)
//   cancelled        `connectors.signInCancel`, or a second press for the same configured connector from any session
//                    (Decision Log 14: one sign-in per connector at a time, since every session's engine writes the same
//                    credential). A connector is its configuration: name and scope, and the directory for a project or
//                    local one; servers that only share a name are separate connectors. A press for the same server name
//                    in the same session cancels too, whatever its configuration: the engine knows a flow only by its
//                    server name (mcp_authenticate and the callback carry no scope), so a second flow replaces the
//                    first and refuses its callback (findings-m4 3, 4).
//
// P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §E, §F; D17): the machine's, composed with
// the connectors by the spine's root: the listener binds this machine's loopback, the authorization URL opens through
// the client port on the client that asked (OX4; `noClient` when it has gone), and a sign-in in flight keeps the part
// busy, so a release waits for it (CALLBACK_MS bounds it).
//
// P5 O7 M5c (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Consent and the client port"; A15): a remote
// asker names its device's loopback port (`callback`). The operation arms the relayed receiver for that client and port
// at its start (./relayed-callback.ts; a port this client has armed is refused: the receipt, then a failure, nothing
// else changed), the engine is given the device's redirect and nothing binds here, and the device relays the browser's
// return as `connectors.callback`, answered by this operation's own handler. An engine that keeps its own `localhost`
// listener (`redirectScheme` other than `custom`) cannot be relayed: the operation ends before any browser opens,
// "sign in on <machine>". An asker whose channel ends before the return ends the operation (no return can reach it under
// another ref); one past its return finishes.
//
// UX wave U11a M8 (docs/doperpowers/plans/2026-11-12-ux-wave-U11a-settings-connectors-org.md, §A): a dynamic connector,
// one a plugin brings (`plugin:<plugin>:<server>`) or one of MAWS's own list (given with --mcp-config), which the
// session's mcp_status lists with scope `dynamic` (`connectors.signInDynamicServer`). It is its machine and its name: no
// folder, and apart from a file-scope server of the name. Its check is the session's own server, and for a press from a
// row of MAWS's own list the entry the engine host answers now, of the revision the row was drawn with
// (./sign-in-entry.ts `dynamicRefusal`). No file names it, so the engine's "Server not found" ends it at once. Its
// redirect, per kind, is DYNAMIC_REDIRECT's (P1, spikes/p4-aggregator/findings-m4.txt, part "UX wave U11a, M1": MAWS's
// listener for both).
//
// UX wave U11h (docs/doperpowers/plans/2026-11-14-ux-wave-U11h-plugin-connectors.md, §B, "The guarantee, and the sign-in
// rule"): a press from a plugin's row in Customize, a `plugin:` name with the revision of its entry (`heldToRule`), is held
// to the rule's four parts (./sign-in-entry.ts) at three points, since each of the operation's waits is long enough for
// the engine to change a session's plugins by itself and it signs in whichever server stands under the name at its call:
// (1) at the press, and its baseline judged by (b) and (c), so "already connected" is never said of a server outside the
// entry's address; (2) inside the queued call, immediately before `mcp_authenticate`; (3) after the engine's answer, before
// it is acted on in any way (the browser, the end with none, the engine's own listener). Points 2 and 3 read the status
// afresh, judge the entry kept at point 1, and also require that nothing moved since: the session's `pluginsObservedAt`
// is point 1's, no operation of MAWS's plugin runner is under way, no `plugins.changed` was heard. A failure at point 3
// ends MAWS's operation as a cancel does and sends the engine nothing: its flow ends by its own timer or the next call for
// the name. What two passing checks cannot see (a swap and a swap back between them, or to a server at the entry's
// address while the reported list still shows this plugin alone) is the landing's named residue, G2.
//
// The engine's own pending flow is left to lapse; a new `mcp_authenticate` starts a new flow and the engine refuses the
// old flow's callback (findings-m4 3, 4). No event carries the authorization URL, a code or a state. MAWS's own OAuth
// store (./oauth-store.ts) is not involved. `mcp_set_servers` is never used (it drops the session's SDK server).
import { randomUUID } from 'node:crypto';
import { isNoClient, NO_CLIENT_REASON, type ClientPort } from '@shared/client/port';
import type { ClientRef } from '@shared/ipc/client';
import type { CommandInput, CommandName, CommandOutput, CommandResult } from '@shared/ipc/schema';
import { CONNECTOR_ALREADY_CONNECTED, type ConnectorSignInChanged } from '@shared/ipc/schema/connectors';
import { refusalReason } from '@shared/ipc/remote-unavailable';
import type { ServicesBus } from '@shared/spine/bus';
import { Work, type Settling } from '../work';
import type { SessionPlugin } from '@shared/plugins/plugin-connector';
import { dynamicRefusal, entryRefusal, pluginEntryChanged, pluginEntryOf, pluginOwnerRefusal, pluginServerRefusal, PLUGINS_CHANGED, type LiveServer, type PluginEntry } from './sign-in-entry';
import { OAUTH_CALLBACK_HOST, type ListenLoopback, type LoopbackListener, type LoopbackReply, type LoopbackRequest } from './oauth-callback';
import { createRelayedCallbacks, type RelayedCallbacks, type RelayedReceiver } from './relayed-callback'; // P5 O7 M5c

export const CALLBACK_MS = 5 * 60_000;
export const POLL_MS = 2_000;
export const SETTLE_MS = 15_000; // after an accepted custom callback: how long the signing session may take to read connected
// A server added a moment ago: the engine reads its global config file again about once a second (2.1.309 polls it with
// fs.watchFile, 1000 ms) and answers "Server not found" until it has; MAWS asks again within this window.
export const CONFIG_MS = 10_000;
const CONFIG_POLL_MS = 1_000;
const NOT_READ_YET = /^Server not found: /;
// scalpel-2#3: the end of a sign-in for a server the session already had connected before anything started: no flow is
// started (no consent page opened), since a connection that was already there is no evidence of one.
export const ALREADY_CONNECTED = CONNECTOR_ALREADY_CONNECTED;
const REPLY_FLUSH_MS = 50; // the browser's page written before the listener closes
// UX wave U11a M8 (§A): whose listener a dynamic connector's redirect reaches, per kind, as P1 answered. `maws`: MAWS's
// loopback listener, as for a file-scope connector; `engine`: no redirect is given, the engine keeps its own `localhost`
// listener and the status is watched. A plugin's server is one whose name starts `plugin:`.
const DYNAMIC_REDIRECT: { plugin: 'maws' | 'engine'; own: 'maws' | 'engine' } = { plugin: 'maws', own: 'maws' };
const redirectOf = ({ name, configuration }: Pick<Operation, 'name' | 'configuration'>): 'maws' | 'engine' => (configuration.scope !== 'dynamic' ? 'maws' : DYNAMIC_REDIRECT[name.startsWith('plugin:') ? 'plugin' : 'own']);

type SignInPin = NonNullable<CommandInput<'connectors.signInDynamicServer'>['pressed']>;
type SignInCommand = 'session.mcpAuthenticate' | 'session.mcpOAuthCallback' | 'session.mcpReconnect' | 'session.mcpStatus' | 'customization.serverEndpoints';
export interface SignInHost {
  call<N extends SignInCommand & CommandName>(name: N, input: CommandInput<N>): Promise<CommandResult<N>>;
}

export interface SignInDeps {
  host: SignInHost;
  listen: ListenLoopback;
  port: Pick<ClientPort, 'openExternal'>; // the client port (OX4): the engine's authorization URL, in the asking client's browser
  emit(event: ConnectorSignInChanged): void;
  ready(appSessionId: string, pressed?: SignInPin): boolean; // this process is ready now
  hostPinsSignIn?(): boolean; // an older host would drop the pin
  onSessionGone(listener: (appSessionId: string) => void): () => void; // its process left ready
  // why the session's engine does not use this entry, or null (P5 O7 M8: no path, the entry of the name and scope it uses;
  // U11a M8: a dynamic one, the session's server). U11h: asked at each of the three points of a press held to the rule,
  // with what the operation keeps from point 1 (`kept`); any other press is asked at point 1 alone, as before.
  check(entry: SignInRequest & { appSessionId: string; kept?: Kept }, point: CheckPoint): Promise<string | null>;
  // P5 O7 M5c: a remote asker's relayed receivers (the spine's one registry, shared with the connectors' Connect), and
  // this machine's name, for a sign-in that must be made here. Absent: a registry of its own, and "this machine".
  relayed?: Pick<RelayedCallbacks, 'arm'>;
  machine?: string;
  callbackMs?: number;
  pollMs?: number;
  settleMs?: number;
  configMs?: number;
  configPollMs?: number;
  log?: (line: string) => void;
}

/** A configured connector: its name and scope, and the directory for a project or local one (a user one is the same
 * from every directory). UX wave U11a M8: `dynamic`, a plugin's or one of MAWS's own list, with no folder (cwd null). */
export interface ConnectorConfiguration { name: string; scope: 'user' | 'project' | 'local' | 'dynamic'; cwd: string | null }
// `dynamic` is keyed as `user` is, with no folder
export const connectorKey = ({ name, scope, cwd }: ConnectorConfiguration): string => [scope, scope === 'user' || scope === 'dynamic' ? '' : (cwd ?? ''), name].join('\u0000');

/** What a press asks to sign in: a configured connector, by its file (`connectors.signIn`) or not; for a dynamic one
 * pressed from a row of MAWS's own list, the revision of the configuration that row was drawn with. */
export type SignInRequest = ConnectorConfiguration & { path?: string; entry?: { revision: string } };

/** UX wave U11h (§B): a press held to the sign-in rule at three points, one from a plugin's row in Customize: a dynamic
 * `plugin:` name with the revision of its entry. The session's Connectors dialog names no entry and MAWS's own list no
 * `plugin:` name; both keep U11a's check, at the press alone. */
export const heldToRule = ({ name, scope, entry }: Pick<SignInRequest, 'name' | 'scope' | 'entry'>): boolean => scope === 'dynamic' && entry !== undefined && name.startsWith('plugin:');
export type CheckPoint = 1 | 2 | 3;
/** What point 1 found, which the operation keeps for its later points: the entry, the session's `pluginsObservedAt`, and how many `plugins.changed` had been heard. */
export interface PointOne { entry: PluginEntry & { name: string }; observedAt: string | null; changes: number }
export interface Kept { pointOne?: PointOne }

export interface SignIn extends Settling {
  // P5 O7 M5c: `callback`, a remote asker's loopback port (./relayed-callback.ts)
  start(input: SignInRequest & { appSessionId: string; pressed?: SignInPin }, client: ClientRef | null, callback?: { port: number }): { opId: string };
  cancel(opId: string): boolean;
  stop(): void;
}

type State = ConnectorSignInChanged['state'];
type Reason = NonNullable<ConnectorSignInChanged['reason']>;
const TERMINAL: ReadonlySet<State> = new Set(['done', 'failed', 'cancelled']);

const PAGE = {
  signedIn: 'MAWS received the sign-in. You can close this tab and return to MAWS.',
  declined: 'The sign-in was declined. You can close this tab and return to MAWS.',
  waiting: 'This is not the sign-in MAWS is waiting for.',
};
const PORT_BUSY = 'another sign-in from this device is waiting on the same callback port'; // P5 O7 M5c

interface Operation {
  opId: string;
  name: string;
  pressed?: SignInPin;
  connector: string; // connectorKey
  configuration: SignInRequest; // the entry asked for (P5 O7 M8: by its file, or by its name and scope alone; U11a M8: a dynamic one)
  appSessionId: string;
  client: ClientRef | null; // who asked: the browser the authorization URL opens in
  state: State;
  receiver: RelayedReceiver | null; // P5 O7 M5c: a remote asker's, armed at the start; null: this machine's loopback
  kept: Kept | null; // UX wave U11h: what point 1 found, for a press held to the rule; null for any other press
  listener: LoopbackListener | null;
  timers: Set<NodeJS.Timeout>;
  ended(): void; // P5 O4 D17: its end, for the part's settling
}

export function createSignIn(deps: SignInDeps): SignIn {
  const callbackMs = deps.callbackMs ?? CALLBACK_MS;
  const pollMs = deps.pollMs ?? POLL_MS;
  const settleMs = deps.settleMs ?? SETTLE_MS;
  const configMs = deps.configMs ?? CONFIG_MS;
  const configPollMs = deps.configPollMs ?? CONFIG_POLL_MS;
  const relayed = deps.relayed ?? createRelayedCallbacks(); // P5 O7 M5c
  const machine = deps.machine ?? 'this machine';
  const log = deps.log ?? ((line: string) => console.warn(`[connectors] ${line}`));
  const operations = new Map<string, Operation>(); // live ones, by opId
  const flows = new Work(); // P5 O4 D17: each live operation, until it ends
  const byConnector = new Map<string, string>(); // a configured connector (connectorKey) → its live opId
  const byFlow = new Map<string, string>(); // the engine's flow (flowKey: the session and the server name) → its live opId
  const flowKey = (op: { appSessionId: string; name: string }) => `${op.appSessionId}\u0000${op.name}`;
  // scalpel-2#2: the engine's mcp_authenticate sets its flow up after discovery and installs it when done, so a call still
  // in flight could replace a later call's flow. Each flow's calls go one after another: a replacement's waits for the
  // cancelled operation's to answer (its answer is then dropped), and a call whose operation ended first is not sent.
  const authTail = new Map<string, Promise<unknown>>(); // flowKey → the last mcp_authenticate sent or queued for it
  // UX wave U11h: a press held to the rule is checked inside the queued call, after the wait behind an earlier one and
  // immediately before its own is sent (point 2)
  const authenticateInOrder = (op: Operation, input: CommandInput<'session.mcpAuthenticate'>) => {
    const key = flowKey(op);
    const send = () => ask(op, 'session.mcpAuthenticate', input);
    // a cancel that lands between the passing check and the send is honoured: the operation is confirmed live again
    const call = (authTail.get(key) ?? Promise.resolve()).then(() => (!live(op) ? null : op.kept === null ? send() : passes(op, 2).then((passed) => (passed && live(op) ? send() : null))));
    const tail = call.catch(() => {});
    authTail.set(key, tail);
    void tail.then(() => authTail.get(key) === tail && authTail.delete(key));
    return call;
  };

  const live = (op: Operation) => !TERMINAL.has(op.state);
  // UX wave U11h: the request the check is asked with; a press held to the rule carries what the operation keeps
  const checkRequest = (op: Operation) => ({ ...op.configuration, appSessionId: op.appSessionId, ...(op.kept !== null && { kept: op.kept }) });
  // A later point of a press held to the rule: true when it passes; false once its failure ended the operation, or the
  // operation ended meanwhile
  const passes = async (op: Operation, point: 2 | 3): Promise<boolean> => {
    const refusal = await deps.check(checkRequest(op), point);
    if (!live(op)) return false;
    if (refusal === null) return true;
    fail(op, 'other_entry', refusal);
    return false;
  };
  const move = (op: Operation, state: State, extra: { reason?: Reason; message?: string | null; where?: 'here' | 'new_sessions' } = {}) => {
    if (!live(op)) return;
    op.state = state;
    if (TERMINAL.has(state)) {
      for (const timer of op.timers) clearTimeout(timer);
      op.timers.clear();
      void op.listener?.close();
      op.listener = null;
      op.receiver?.release(); // P5 O7 M5c: this operation's arming alone, listened on or not
      operations.delete(op.opId);
      op.ended();
      if (byConnector.get(op.connector) === op.opId) byConnector.delete(op.connector);
      if (byFlow.get(flowKey(op)) === op.opId) byFlow.delete(flowKey(op));
    }
    deps.emit({ opId: op.opId, name: op.name, state, reason: extra.reason ?? null, message: extra.message ?? null, where: extra.where ?? null });
  };
  const fail = (op: Operation, reason: Reason, message: string | null = null) => move(op, 'failed', { reason, message });
  // A step the operation takes after `ms` if it is still live; the answer clears it sooner.
  const later = (op: Operation, ms: number, run: () => void): (() => void) => {
    const timer = setTimeout(() => {
      op.timers.delete(timer);
      if (live(op)) run();
    }, ms);
    op.timers.add(timer);
    return () => {
      clearTimeout(timer);
      op.timers.delete(timer);
    };
  };

  // The machine's receipt can outlive the launch, and even the host. Check before replacing an operation
  // and on each call; the host checks again where it takes the engine's control client.
  const pinFailure = (appSessionId: string, pressed?: SignInPin): { reason: Reason; message?: string } | null => {
    if (!pressed) return null;
    if (!deps.hostPinsSignIn?.()) return { reason: 'engine', message: refusalReason('connectors.signInDynamicServer', machine, 'host-older') };
    return deps.ready(appSessionId, pressed) ? null : { reason: 'session_exited' };
  };

  // A host call that answered: its value, or null after failing the operation (a session gone is `session_exited`).
  async function ask<N extends SignInCommand>(op: Operation, name: N, input: CommandInput<N>): Promise<CommandOutput<N> | null> {
    const problem = pinFailure(op.appSessionId, op.pressed);
    if (problem) {
      move(op, 'failed', problem);
      return null;
    }
    let result: CommandResult<N>;
    try {
      const pinned = op.pressed && name !== 'session.mcpStatus' ? { ...input, pressed: op.pressed } : input;
      result = await deps.host.call(name, pinned);
    } catch (error) {
      result = { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } } as CommandResult<N>;
    }
    if (!live(op)) return null;
    if (op.pressed && !deps.ready(op.appSessionId, op.pressed)) {
      fail(op, 'session_exited');
      return null;
    }
    if (result.ok) return result.value as CommandOutput<N>;
    if (!deps.ready(op.appSessionId)) fail(op, 'session_exited');
    else fail(op, 'engine', result.error.message);
    return null;
  }

  type Server = LiveServer & { status: string; error?: unknown };
  const serverOf = async (op: Operation): Promise<Server | null | undefined> => {
    const status = await ask(op, 'session.mcpStatus', { appSessionId: op.appSessionId });
    if (status === null) return undefined; // the operation failed
    return ((status.mcpServers as Server[]).find((server) => server.name === op.name) ?? null);
  };

  // watching_status. `until`: when to give up; `settled`: what the end then is (the custom callback was accepted, so the
  // credential is stored: done for new sessions), else a timeout.
  function watch(op: Operation, until: number, settled: boolean): void {
    const poll = async () => {
      const server = await serverOf(op);
      if (server === undefined || !live(op)) return;
      if (server?.status === 'connected') return move(op, 'done', { where: 'here' });
      if (server?.status === 'failed' && !settled) return fail(op, 'engine', typeof server.error === 'string' ? server.error : null);
      if (Date.now() >= until) return settled ? move(op, 'done', { where: 'new_sessions' }) : fail(op, 'timeout');
      later(op, pollMs, () => void poll());
    };
    void poll();
  }

  async function submit(op: Operation, callbackUrl: string, declined: boolean): Promise<void> {
    if (!live(op)) return;
    const answer = await ask(op, 'session.mcpOAuthCallback', { appSessionId: op.appSessionId, serverName: op.name, callbackUrl });
    if (answer === null) return;
    if (!answer.ok) return fail(op, declined ? 'denied' : 'engine', answer.message);
    // accepted: the token is stored; the engine reconnects nothing itself after a callback that came this way
    const reconnect = await ask(op, 'session.mcpReconnect', { appSessionId: op.appSessionId, serverName: op.name });
    if (reconnect === null) return;
    move(op, 'watching_status');
    watch(op, Date.now() + settleMs, true);
  }

  async function run(op: Operation): Promise<void> {
    if (!deps.ready(op.appSessionId)) return fail(op, 'no_session');
    const refusal = await deps.check(checkRequest(op), 1);
    if (!live(op)) return;
    if (refusal !== null) return fail(op, 'other_entry', refusal);
    const before = await serverOf(op); // the baseline: a connection already there is not this flow's
    if (before === undefined || !live(op)) return;
    // UX wave U11h: point 1's baseline is a status read like any other, judged by (b) and (c) against the entry point 1 kept;
    // and "already connected" is a report of a sign-in, so before it is said the session is judged as point 3 judges one:
    // (a) on the list it reports now, and nothing moved since point 1
    if (op.kept !== null) {
      if (op.kept.pointOne === undefined) throw new Error(`the check of ${op.name} kept no entry at its first point`);
      const different = pluginServerRefusal(op.kept.pointOne.entry, before === null ? [] : [before]);
      if (different !== null) return fail(op, 'other_entry', different);
      if (before?.status === 'connected' && !(await passes(op, 3))) return;
      if (!live(op)) return;
    }
    if (before?.status === 'connected') return move(op, 'done', { where: 'here', message: ALREADY_CONNECTED });
    let expected: string | null = null; // the engine's state, once it answered
    let port = 0;
    let endWait = () => {}; // clears waiting_callback's deadline once the callback is taken
    const handle = (request: LoopbackRequest): LoopbackReply => {
      const url = new URL(request.url, `http://${OAUTH_CALLBACK_HOST}:${port}`);
      if (!live(op) || op.state !== 'waiting_callback' || request.method !== 'GET' || url.pathname !== '/callback' || expected === null || url.searchParams.get('state') !== expected) return { status: 400, body: PAGE.waiting };
      const declined = url.searchParams.has('error');
      const listener = op.listener;
      op.listener = null;
      endWait();
      move(op, 'submitting');
      // the page is answered first; the listener closes once it is written (it takes no second request), then MAWS submits
      setTimeout(() => void (listener?.close() ?? Promise.resolve()).then(() => submit(op, `http://${OAUTH_CALLBACK_HOST}:${port}${request.url}`, declined)), REPLY_FLUSH_MS);
      return { status: 200, body: declined ? PAGE.declined : PAGE.signedIn };
    };
    try {
      op.listener = await (op.receiver?.listen ?? deps.listen)(handle, { state: () => expected }); // P5 O7 M5c: binds nothing for a remote asker, and routes on the engine's state
    } catch (error) {
      return fail(op, 'engine', `MAWS could not listen for the sign-in's return: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!live(op)) return void op.listener?.close();
    port = op.listener.port;
    const redirectUri = redirectOf(op) === 'maws' ? `http://${OAUTH_CALLBACK_HOST}:${port}/callback` : null;
    const authenticate = () => authenticateInOrder(op, { appSessionId: op.appSessionId, serverName: op.name, redirectUri });
    // a dynamic server is never read from a file later: the engine not knowing it is the end (U11a M8)
    const notReadBy = op.configuration.scope === 'dynamic' ? 0 : Date.now() + configMs;
    let auth = await authenticate();
    while (auth !== null && !auth.ok && NOT_READ_YET.test(auth.message) && Date.now() < notReadBy) {
      await new Promise((resolve) => setTimeout(resolve, configPollMs));
      if (!live(op)) return;
      auth = await authenticate();
    }
    if (auth === null) return;
    if (!auth.ok) return fail(op, 'engine', auth.message);
    // UX wave U11h: point 3, before the answer is acted on in any way; a failure ends the operation as a cancel does
    // (listener closed, later answers dropped) and sends the engine nothing
    if (op.kept !== null && (!(await passes(op, 3)) || !live(op))) return; // a cancel meanwhile is honoured
    const { authUrl, requiresUserAction, redirectScheme, state } = auth.answer;
    if (authUrl === undefined || requiresUserAction === false) return move(op, 'done', { where: 'here' });
    move(op, 'waiting_browser');
    // Ready for the browser's return before asking the port to open it: the browser can finish before the port answers.
    let waiting: State;
    if (redirectScheme === 'custom' && typeof state === 'string') {
      expected = state;
      move(op, (waiting = 'waiting_callback'));
      endWait = later(op, callbackMs, () => fail(op, 'timeout'));
    } else {
      // P5 O7 M5c: the engine listens on this machine's loopback, which a remote asker's browser cannot reach
      if (op.receiver !== null) return fail(op, 'engine', `sign in on ${machine}`);
      // the engine's own listener receives the redirect; MAWS's is not needed
      void op.listener?.close();
      op.listener = null;
      move(op, (waiting = 'watching_status'));
      watch(op, Date.now() + callbackMs, false);
    }
    let notOpened: string | null; // why the hand-off failed, an answer's reason or a throw's message; null once opened
    try {
      const opened = await deps.port.openExternal(op.client, { url: authUrl });
      notOpened = isNoClient(opened) ? NO_CLIENT_REASON : opened.opened ? null : opened.reason;
    } catch (error) {
      notOpened = error instanceof Error ? error.message : String(error);
    }
    // only an operation still waiting on that browser fails: a callback, a cancel or an end meanwhile stands
    if (notOpened !== null && live(op) && op.state === waiting) fail(op, 'engine', `the authorization URL was not opened: ${notOpened}`);
  }

  const unsubscribe = deps.onSessionGone((appSessionId) => {
    for (const op of [...operations.values()]) if (op.appSessionId === appSessionId) fail(op, 'session_exited');
  });

  return {
    start({ name, scope, cwd, path, entry, appSessionId, pressed }, client, callback) {
      const connector = connectorKey({ name, scope, cwd });
      // P5 O7 M5c: the remote asker's arming first, so a port it has armed already refuses this one and changes nothing
      // else: the receipt, then the failure; an asker gone before the return ends the operation
      const opId = randomUUID();
      let refused = pinFailure(appSessionId, pressed);
      let receiver: RelayedReceiver | null = null;
      if (!refused && callback !== undefined) {
        receiver = client === null ? null : relayed.arm(client, callback.port, () => {
          const op = operations.get(opId);
          if (op) fail(op, 'engine', `the connection to ${machine} ended before the sign-in returned`);
        });
        if (receiver === null) refused = { reason: 'engine', message: PORT_BUSY };
      }
      // the connector's running sign-in, and the one driving this session's engine flow for the name
      if (!refused) {
        for (const previous of new Set([byConnector.get(connector), byFlow.get(flowKey({ appSessionId, name }))])) {
          const op = previous === undefined ? undefined : operations.get(previous);
          if (op) move(op, 'cancelled');
        }
      }
      let ended!: () => void;
      void flows.track(new Promise<void>((resolve) => (ended = resolve)));
      const op: Operation = { opId, name, connector, pressed, configuration: { name, scope, cwd, path, entry }, appSessionId, client, state: 'starting', receiver, kept: heldToRule({ name, scope, entry }) ? {} : null, listener: null, timers: new Set(), ended };
      operations.set(op.opId, op);
      if (!refused) {
        byConnector.set(connector, op.opId);
        byFlow.set(flowKey(op), op.opId);
      }
      deps.emit({ opId: op.opId, name, state: 'starting', reason: null, message: null, where: null });
      if (refused) {
        queueMicrotask(() => move(op, 'failed', refused));
        return { opId: op.opId };
      }
      queueMicrotask(() => void run(op).catch((error: unknown) => {
        log(`sign-in to ${name} failed: ${error instanceof Error ? error.message : String(error)}`);
        fail(op, 'engine', error instanceof Error ? error.message : String(error));
      }));
      return { opId: op.opId };
    },
    cancel(opId) {
      const op = operations.get(opId);
      if (!op) return false;
      move(op, 'cancelled');
      return true;
    },
    stop() {
      unsubscribe();
      for (const op of [...operations.values()]) move(op, 'cancelled');
    },
    busy: () => flows.busy(),
    settled: () => flows.settled(),
  };
}

// ---- the spine's wiring --------------------------------------------------------------------------------------------

/** What the service reads of a session's status: its process and folder, and (UX wave U11h) the plugins the engine last
 * reported and when (`EngineSessionStatus.plugins`, `pluginsObservedAt`); absent, the session counts as having reported none. */
export interface SessionReport { process: string; cwd: string; launchId?: string; engineSessionId?: string | null; plugins?: readonly SessionPlugin[]; pluginsObservedAt?: string | null }

export interface SignInServiceDeps {
  bus: Pick<ServicesBus, 'register' | 'emit'>;
  host: SignInHost;
  onSessionStatus(listener: (payload: { appSessionId: string; status: SessionReport }) => void): () => void;
  onHostLost(listener: () => void): () => void; // the engine host left ready: every session with it
  // P5 O4 M2 (D30): the engine host's sessions as it lists them now, read at the start and each time it streams again,
  // since the spine may load long after a session became ready (its status then announced to no one here). Read at the
  // start only while the host streams: on the daemon shape a dispatch to a parked host starts it, ahead of the
  // discovery wake that waits only for a host it woke (src/mawsd/discovery-wake.ts)
  sessions(): Promise<readonly ({ appSessionId: string } & SessionReport)[]>;
  hostPinsSignIn?(): boolean;
  hostStreaming(): boolean;
  onHostStreaming(listener: () => void): () => void;
  // UX wave U11h (§B, "Nothing moved since point 1"): the engine host's plugin runner's operations and its plugin and
  // marketplace changes. The spine's root gives both; a press held to the rule hears nothing move where one is absent.
  onPluginsOperation?(listener: (event: { opId: string; phase: string }) => void): () => void;
  onPluginsChanged?(listener: () => void): () => void;
  port: Pick<ClientPort, 'openExternal'>;
  listen: ListenLoopback;
  relayed: Pick<RelayedCallbacks, 'arm'>; // P5 O7 M5c: the spine's registry, shared with the connectors
  machine: string; // P5 O7 M5c: this machine's name
}

// `connectors.signIn` and `connectors.signInCancel`, over the sessions the spine hears ready from the engine host.
export function startSignIn(deps: SignInServiceDeps): Settling & { stop(): void } {
  // a ready session → its directory and (UX wave U11h) the plugins it last reported, kept from its status until it leaves
  const keptOf = ({ cwd, launchId, engineSessionId, plugins, pluginsObservedAt }: SessionReport) => ({ cwd, launchId, engineSessionId, plugins: plugins ?? [], observedAt: plugins === undefined ? null : (pluginsObservedAt ?? null) });
  const ready = new Map<string, ReturnType<typeof keptOf>>();
  const goneListeners = new Set<(appSessionId: string) => void>();
  const gone = (appSessionId: string) => {
    ready.delete(appSessionId);
    for (const listener of goneListeners) listener(appSessionId);
  };
  const listings = new Set<Set<string>>(); // per listing in flight, the sessions a status was heard for since it began
  const offStatus = deps.onSessionStatus(({ appSessionId, status }) => {
    for (const heard of listings) heard.add(appSessionId);
    if (status.process === 'ready') ready.set(appSessionId, keptOf(status));
    else if (ready.has(appSessionId)) gone(appSessionId);
  });
  // UX wave U11h: what tells a later point that plugins moved since point 1, beside the session's pluginsObservedAt
  const running = new Set<string>(); // the plugin runner's operations begun and not done
  let pluginChanges = 0; // the plugins.changed heard
  const offOperation = deps.onPluginsOperation?.(({ opId, phase }) => void (phase === 'done' ? running.delete(opId) : running.add(opId))) ?? (() => {});
  const offChanged = deps.onPluginsChanged?.(() => void (pluginChanges += 1)) ?? (() => {});
  const offHost = deps.onHostLost(() => {
    running.clear(); // the runner is the host's, and left with it
    [...ready.keys()].forEach(gone);
  });
  // a session the listing names ready is ready, unless a status heard meanwhile said otherwise (it is the newer word)
  let stopped = false;
  const learn = async () => {
    const heard = new Set<string>();
    listings.add(heard);
    try {
      const sessions = await deps.sessions();
      if (stopped) return;
      for (const listed of sessions) if (listed.process === 'ready' && !heard.has(listed.appSessionId) && !ready.has(listed.appSessionId)) ready.set(listed.appSessionId, keptOf(listed));
    } catch {
      // the host is not answering: its next streaming notice reads again
    } finally {
      listings.delete(heard);
    }
  };
  if (deps.hostStreaming()) void learn();
  const offStreaming = deps.onHostStreaming(() => void learn());
  // the entries the session's engine reads, from its own directory, as the inventory reads them (scalpel-2#1), and the
  // server it holds, as its mcp_status reports it (fix-D#4). U11a M8: a dynamic connector is the session's server, and
  // for a press that names an entry, MAWS's own entries as the host answers them now, read once: that one read gives the
  // entry's revision and its address, and both comparisons use it.
  const check: SignInDeps['check'] = async ({ appSessionId, entry, kept, ...requested }, point) => {
    const cwd = ready.get(appSessionId)?.cwd;
    if (cwd === undefined) return 'that session is not ready';
    if (kept !== undefined && entry !== undefined) return pluginCheck(appSessionId, cwd, { name: requested.name, revision: entry.revision }, kept, point);
    const [read, status] = await Promise.all([requested.scope === 'dynamic' && entry === undefined ? null : deps.host.call('customization.serverEndpoints', { cwd: requested.scope === 'dynamic' ? null : cwd }), deps.host.call('session.mcpStatus', { appSessionId })]);
    if (read !== null && !read.ok) return `that session’s configuration could not be read: ${read.error.message}`;
    if (!status.ok) return `that session’s servers could not be read: ${status.error.message}`;
    if (requested.scope === 'dynamic') return dynamicRefusal({ name: requested.name, entry }, status.value.mcpServers, read?.value.servers ?? []);
    return entryRefusal({ ...requested, scope: requested.scope }, cwd, read!.value.servers, status.value.mcpServers);
  };
  // UX wave U11h (§B, "The check"): a press from a plugin's row. Point 1 reads the endpoints at the session's own folder and
  // its status together, finds the entry by name and revision (d), then judges (a) on the plugins the session last
  // reported, (b) and (c) on its server of the name, and keeps what it found; points 2 and 3 read the status afresh and
  // judge the kept entry again, and that nothing moved since, in one sentence.
  async function pluginCheck(appSessionId: string, cwd: string, press: { name: string; revision: string }, kept: Kept, point: CheckPoint): Promise<string | null> {
    if (point === 1) {
      const [read, status] = await Promise.all([deps.host.call('customization.serverEndpoints', { cwd }), deps.host.call('session.mcpStatus', { appSessionId })]);
      if (!read.ok) return `that session’s configuration could not be read: ${read.error.message}`;
      if (!status.ok) return `that session’s servers could not be read: ${status.error.message}`;
      const entry = pluginEntryOf(press, read.value.pluginServers ?? []);
      if (entry === null) return pluginEntryChanged(press.name);
      const session = ready.get(appSessionId); // the list it last reported, once both reads have answered
      if (session === undefined) return 'that session is not ready';
      const refusal = pluginOwnerRefusal(entry, session.plugins, session.observedAt) ?? pluginServerRefusal(entry, status.value.mcpServers);
      if (refusal !== null) return refusal;
      kept.pointOne = { entry, observedAt: session.observedAt, changes: pluginChanges };
      return null;
    }
    const pointOne = kept.pointOne;
    if (pointOne === undefined) return PLUGINS_CHANGED; // no point 1 passed: nothing to hold the session to
    const status = await deps.host.call('session.mcpStatus', { appSessionId });
    if (!status.ok) return `that session’s servers could not be read: ${status.error.message}`;
    const session = ready.get(appSessionId);
    if (session === undefined) return 'that session is not ready';
    const moved = session.observedAt !== pointOne.observedAt || running.size > 0 || pluginChanges !== pointOne.changes;
    if (moved || pluginOwnerRefusal(pointOne.entry, session.plugins, session.observedAt) !== null || pluginServerRefusal(pointOne.entry, status.value.mcpServers) !== null) return PLUGINS_CHANGED;
    return null;
  }
  const signIn = createSignIn({
    host: deps.host,
    listen: deps.listen,
    relayed: deps.relayed,
    machine: deps.machine,
    port: deps.port,
    emit: (event) => void deps.bus.emit('connectors.signInChanged', event),
    hostPinsSignIn: deps.hostPinsSignIn,
    ready: (appSessionId, pressed) => {
      const session = ready.get(appSessionId);
      return session !== undefined && (!pressed || (session.launchId === pressed.launchId && session.engineSessionId === pressed.engineSessionId));
    },
    onSessionGone: (listener) => (goneListeners.add(listener), () => goneListeners.delete(listener)),
    check,
  });
  deps.bus.register('connectors.signIn', ({ name, scope, cwd, path, appSessionId, callback }, { client }) => signIn.start({ name, scope, cwd, path, appSessionId }, client, callback));
  // P5 O7 M8: the server the session's engine uses for the name, of the scope asked, its entry read here (`check`)
  deps.bus.register('connectors.signInServer', ({ name, scope, cwd, appSessionId, callback }, { client }) => signIn.start({ name, scope, cwd, appSessionId }, client, callback));
  // UX wave U11a M8 (§A): a dynamic connector, the session's own server of the name; nothing at the door decides it
  deps.bus.register('connectors.signInDynamicServer', ({ name, appSessionId, entry, callback, pressed }, { client }) => signIn.start({ name, scope: 'dynamic', cwd: null, appSessionId, entry, pressed }, client, callback));
  deps.bus.register('connectors.signInCancel', ({ opId }) => ({ cancelled: signIn.cancel(opId) }));
  return {
    busy: () => signIn.busy(),
    settled: () => signIn.settled(),
    stop() {
      stopped = true;
      offStatus();
      offHost();
      offStreaming();
      offOperation();
      offChanged();
      signIn.stop();
    },
  };
}

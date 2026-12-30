// Remote lane B through a real link against a real endpoint (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md,
// M2's "Proves" for this file; acceptance 1's main half and acceptance 5): the endpoint's own harness
// (test/endpoint/sub-harness.ts) on its direct listener at loopback, with its fake engine host and fake spine; O7's
// `createRemoteLink` driven by the profile's real device keys as a device of the machine's owner
// (test/machines/remote-link.local.test.ts's pattern); and the adapter reached as the router reaches it, `routeLaneB` over the
// manager's path, which here is `dispatchOverLink` on the same link (how the pane's reads reach the machine). The tabs
// are a `main.tabs` value the suite moves.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { open as openFile } from 'node:fs/promises';
import { createServer, get as httpGet, type Server } from 'node:http';
import { connect as dialTcp, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { keyId, memoryOrgView, signRecord, SIGNING_DOMAINS, type Action, type ByteDuplex, type Grant, type SignedOrgState } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { OUTSIDE_FILES_CAPABILITY } from '@shared/files/outside';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { endableClientRef, type ClientRef, type EndableClientRef, type HandlerContext } from '@shared/ipc/client';
import type { FilesReadOutput, FilesUploadInput, FilesUploadOutput } from '@shared/ipc/schema/files';
import type { PtyAttach } from '@shared/ipc/schema/pty';
import type { HostResponse } from '@shared/ipc/host-protocol';
import type { CommandName, CommandResult, EventName } from '@shared/ipc/schema';
import { NO_PROJECT } from '@shared/ipc/schema/layout';
import type { RemoteSession } from '@shared/ipc/schema/remote';
import { validateEventPayload } from '@shared/ipc/validate';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { loadDeviceKeys } from '../../src/main/device/keys';
import { createStepUp } from '../../src/main/device/step-up';
import type { ClientWindowShown } from '../../src/main/client/window-shown';
import { harnessConfirmation } from '../../src/main/device/step-up-sheet';
import { DEVICE_CAPABILITIES } from '../../src/main/machines/remote/capabilities';
import type { MainContext } from '../../src/main/ipc/router';
import { createRemoteLaneB, ENGINE_HOST_ACTS, MACHINE_ACTS, routeLaneB, type RemoteLaneB, type RemoteLaneBTiming } from '../../src/main/lane-b/remote';
import { PTY_ACTS } from '../../src/main/lane-b/remote-pty';
import { FolderBindings } from '../../src/services/folders/bindings';
import { registerFolderHandlers } from '../../src/services/folders/register';
import { dialDirect } from '../../src/main/machines/remote/carriers';
import { dispatchOverLink } from '../../src/main/machines/remote/dispatch';
import { createRemoteLink, type ActOutcome, type RemoteLink } from '../../src/main/machines/remote/link';
import type { RemoteTiming } from '../../src/main/machines/remote/timing';
import type { CommandBudgets } from '../../src/main/machines/budgets';
import { COMMAND_BUDGETS_MS } from '../../src/services/command-budgets';
import { validateCommandOutput } from '@shared/ipc/validate';
import { heldOrgSession, watchedView, type SignedIn } from '../../src/main/org/session';
import { OFFERS } from '../../src/endpoint/offers';
import { registerFilesHandlers, type FilesHandlers } from '../../src/services/files/register';
import { FILES_REFUSAL } from '../../src/services/files/service'; // UX wave U6f: the sentence the adapter recognises
import { createUpload } from '../../src/services/files/upload';
import { registerGitHandlers } from '../../src/services/git/register';
import { WorktreeService } from '../../src/services/git/worktrees';
import { registerWorktreeHandlers } from '../../src/services/git/worktrees-register';
import { createGitRunner } from '../../src/services/git/runner';
import { GitService } from '../../src/services/git/service';
import { GitFixture } from '../support/git-fixture';
import { endorsed, iso, successor } from '../endpoint/org-fixtures';
import { act as sendAct, CHECKOUT, done as doneOf, FakeEngineHost, makeOrg, openRemote, ORG, sleep, sminos, startEndpoint, stopAll, until, type Fixture, type HostSession, type Org, type Remote, type StartOptions } from '../endpoint/sub-harness';
import { FakePtyHost } from '../endpoint/fake-pty-host';
import { item, project, record, status } from '../support/builders';
import { CONNECTOR_ART, CONNECTOR_FP, FakeConnectorHost } from '../support/fake-connector-host';
import { fakeSpineView } from '../support/fake-spine-view';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import type { AttentionItem } from '@shared/graph/attention';
import type { NotificationHandle, NotifyRequest } from '@shared/client/port';
import { startNotifier } from '../../src/main/attention/notifier';
import { EventEmitter } from 'node:events';
import { decodeFrame, encodeFrame, type Frame } from '@artifacts/provider/frames';
import { PortProvider } from '@artifacts/provider/port';
import { applyV1, diffV1, newDoc, onUpdate, stateVector, transact, type Doc } from '@artifacts/yjs';
import { DOC_PORT_CHANNEL } from '@shared/ipc/doc-port';
import { startArtifacts, type ArtifactsDeps } from '../../src/main/artifacts';
import { clientOf } from '../../src/main/ipc/clients';
import { BRIDGE_SCRIPT } from '../../src/services/artifacts/scheme/bridge-script';
import { fakeDocuments, fakeServices, scratchArtifacts, type FakeServices } from '../endpoint/fake-services';
import { End } from './port-pair';
import { LaunchWindow, playLaunch } from '../support/launch-window'; // RW5
import { ENGINE_FIRST_ANSWER_CAPABILITY, ENGINE_OPENING_CAPABILITY } from '@shared/host/socket-protocol'; // RW5
import { FakeLink } from './fake-link'; // UX wave U6f: the device's link whose acts a real endpoint runs
// P5 O7 M5c: the machine's connectors as the spine's root composes them
import { oauthIdentityOf } from '@shared/connectors/oauth-types';
import type { DirectSource } from '@shared/ipc/schema/connectors';
import { createServicesFront, type ServicesFront } from '../../src/mawsd/front';
import { startDelivery } from '../../src/services/delivery';
import { composeConnectors } from '../../src/services/connectors';
import { fileKeyCustody } from '../../src/services/connectors/custody';
import type { DirectRoute } from '../../src/services/connectors/direct-route';
import type { ConnectorOAuthProvider } from '../../src/services/connectors/oauth-provider';
import { startSignIn } from '../../src/services/connectors/sign-in';
import { createRelayedCallbacks } from '../../src/services/connectors/relayed-callback';
import { productionConnectorOAuth } from '../../src/services/connectors/root';

// The endpoint's `h2` list, the build's own by default, which a case narrows to an endpoint of an earlier build; each
// case starts from the whole list again.
const endpointCaps = vi.hoisted(() => ({ list: [] as string[], full: [] as string[] }));
vi.mock('../../src/endpoint/capabilities', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/endpoint/capabilities')>();
  endpointCaps.full = [...real.ENDPOINT_CAPABILITIES];
  endpointCaps.list.splice(0, Infinity, ...endpointCaps.full);
  return { ENDPOINT_CAPABILITIES: endpointCaps.list };
});
// P5 O7 M5b: main's scheme chain as `startArtifacts` installs it on the window's session (src/main/artifacts/index.ts):
// the handler it hands the default session's `protocol.handle`, which a case calls with `Request`s as Chromium would.
const schemes = vi.hoisted(() => ({ handlers: [] as Array<(request: Request) => Promise<Response>> }));
vi.mock('electron', () => {
  const session = (kept: boolean) => ({ protocol: { handle: (_scheme: string, handler: (request: Request) => Promise<Response>) => void (kept && schemes.handlers.push(handler)) } });
  return { protocol: {}, MessageChannelMain: class {}, systemPreferences: {}, session: { defaultSession: session(true), fromPartition: () => session(false) } };
});

/** This case's endpoint lists none of `dropped`. */
function endpointWithout(...dropped: string[]): void {
  endpointCaps.list.splice(0, Infinity, ...endpointCaps.full.filter((c) => !dropped.includes(c)));
  cleanups.push(() => void endpointCaps.list.splice(0, Infinity, ...endpointCaps.full));
}

let org: Org;
const started: Fixture[] = [];
const cleanups: Array<() => void> = [];

beforeAll(async () => {
  org = await makeOrg();
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  await stopAll(started);
});
afterAll(() => stopAll(started));

const OPEN = { perSource: { burst: 1000, perMinute: 60_000 }, overall: { burst: 1000, perMinute: 60_000 } };
const LOCAL = 'local-machine-ref-0001' as MachineRef;

/**
 * The harness's engine host speaking this build's lane B shapes: a status and events that read as `session.status` and
 * `SessionEvent`s do (the harness's own are only what the endpoint needs), and the history of a released session (no host
 * row) that `session.events` answers from its state file.
 */
class LaneBHost extends FakeEngineHost {
  readonly stored = new Map<string, SessionEvent[]>();

  override status(s: HostSession): Record<string, unknown> {
    return { ...status(s.appSessionId), launchId: s.launchId, engineSessionId: s.engineSessionId, cwd: CHECKOUT };
  }

  override event(s: HostSession, seq: number, i: number, fields: Record<string, unknown>): SessionEvent {
    const kind = fields.kind;
    const read =
      kind === 'note'
        ? { kind: 'notice.posted', level: 'info', text: fields.text, key: null }
        : kind === 'permission.requested'
          ? { displayName: null, description: null, decisionReasonType: null, suggestions: [], blockedPath: null, ...fields }
          : kind === 'question.requested'
            ? { ...fields, questions: [{ question: 'Which way?', header: 'Way', options: [{ label: 'left', description: null, preview: null }, { label: 'right', description: null, preview: null }], multiSelect: false }] }
            : fields;
    return super.event(s, seq, i, read);
  }

  override answer(owner: string, name: string, input: unknown): HostResponse {
    const fields = (input ?? {}) as { appSessionId?: string; afterSeq?: number | null; limit?: number | null; before?: string; maxBytes?: number };
    const app = fields.appSessionId;
    const history = app === undefined || this.sessions.has(app) ? undefined : this.stored.get(app);
    if (name === 'session.events' && history !== undefined) return { t: 'res', id: '0', ok: true, value: diskWindow(history, fields.before, fields.limit ?? null, fields.maxBytes) };
    // P5 O7 M4: a live launch's page within a byte budget, as the engine host's stream answers one
    if (name === 'session.events' && app !== undefined && fields.maxBytes !== undefined) return { t: 'res', id: '0', ok: true, value: livePage(this.session(app).rows, fields.afterSeq ?? null, fields.maxBytes) };
    return super.answer(owner, name, input);
  }
}

const utf8 = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

/**
 * A released session's history as the engine host reads it from the transcript: without a budget the whole window
 * before `before` (the default window keeps whole turns, past any channel), or with `limit` N its first N events; within
 * one (P5 O7 M4) the newest events before `before` that fit with the answer's envelope, `earlier` reaching the rest, an
 * event alone past it left out.
 */
function diskWindow(history: SessionEvent[], before: string | undefined, limit: number | null, maxBytes: number | undefined): Record<string, unknown> {
  const end = before === undefined ? history.length : history.findIndex((e) => e.id === before);
  if (maxBytes === undefined && before === undefined && limit !== null) return { events: history.slice(0, limit), lastSeq: 0, complete: true };
  if (maxBytes === undefined) return { events: history.slice(0, end), lastSeq: history.at(-1)?.seq ?? 0, complete: true };
  let start = end;
  let bytes = 1024; // the envelope and the cursor
  while (start > 0) {
    const next = utf8(history[start - 1]) + 1;
    if (bytes + next > maxBytes) break;
    bytes += next;
    start -= 1;
  }
  if (start === end && end > 0) return { events: [], lastSeq: 0, complete: true, earlier: history[end - 1].id, omitted: { events: 1, bytes: utf8(history[end - 1]), seq: null } };
  return { events: history.slice(start, end), lastSeq: 0, complete: true, ...(start > 0 && { earlier: history[start].id }) };
}

/** A live launch's events after `afterSeq` within `maxBytes`: whole rows while they fit, a row alone past it left out. */
function livePage(rows: SessionEvent[][], afterSeq: number | null, maxBytes: number): Record<string, unknown> {
  const after = rows.filter((row) => row.length > 0 && (afterSeq === null || row[0].seq! > afterSeq));
  const events: SessionEvent[] = [];
  let bytes = 256;
  for (const row of after) {
    if (bytes + utf8(row) > maxBytes) {
      if (events.length > 0) return { events, lastSeq: events.at(-1)!.seq, complete: false };
      return { events: [], lastSeq: row[0].seq, complete: false, omitted: { events: row.length, bytes: utf8(row), seq: row[0].seq } };
    }
    bytes += utf8(row);
    events.push(...row);
  }
  return { events, lastSeq: events.at(-1)?.seq ?? afterSeq ?? 0, complete: true };
}

/** A carrier the test can cut, or mute (its inbound bytes dropped: a lost answer). */
type Tap = { mute: boolean };
function tapped(inner: ByteDuplex, tap: Tap): ByteDuplex {
  return {
    send: (bytes) => inner.send(bytes),
    close: (reason) => inner.close(reason),
    onClose: (listener) => inner.onClose?.(listener),
    onBytes: (listener) => inner.onBytes((bytes) => (tap.mute ? undefined : listener(bytes))),
  };
}

type Emitted = { name: EventName; payload: Record<string, unknown> };
/** P5 O7 M5c: a page's window as the window reporter reads it (ClientWindowShown), which a case shows and hides. */
type ShownWindow = ClientWindowShown & { set(shown: boolean): void };
function shownWindow(shown: boolean): ShownWindow {
  const listeners = new Set<() => void>();
  return {
    shown: () => shown,
    closed: () => false,
    onChange: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    set(next) {
      shown = next;
      for (const listener of [...listeners]) listener();
    },
  };
}
/** One MAWS app: its device keys, its link to the machine and its adapter. */
type Device = {
  id: string;
  mac: Awaited<ReturnType<typeof endorsed>>;
  link: RemoteLink;
  adapter: RemoteLaneB;
  emitted: Emitted[];
  /** RW5: hears each as it is emitted. */
  hear: Set<(name: EventName, payload: never) => void>;
  logs: string[];
  carriers: Array<{ carrier: ByteDuplex; tap: Tap }>;
  direct: { dead: boolean };
  /** What step-up was asked to confirm, by summary. */
  confirmed: string[];
  /** P5 O7 M5c: what main told its windows as its own word (`emitOwn`; `connectors.reset {machine}`). */
  own: Emitted[];
  /** P5 O7 M5c: a page of this app whose window is shown or not, as the window reporter reads it. */
  page(id: string, shown?: boolean): { client: EndableClientRef; window: ShownWindow };
  /** P5 O7 M5c: each URL a machine's services asked this device to open (the consent's), in order. */
  opened: string[];
  /** P5 O7 M3: the app quit and started again on this Mac: a new link and a new adapter under the same device keys. */
  restart(): Promise<Device>;
  /** P5 O7 M3: `remote.forward.open` and `.close`, as main's handlers take them. */
  forward(op: 'open' | 'close', port: number): Promise<CommandResult<CommandName>>;
  tabs(...apps: string[]): void;
  /** P5 O7 M6: the roster says the machine, as `Machines.onRemote` does once the manager made its link. */
  roster(): void;
  /** `from`: the page and the session a path-class command is made from (MainContext's `client` and `session`). */
  route(name: string, input: unknown, from?: Partial<MainContext>): Promise<CommandResult<CommandName>>;
  cmd(name: string, input: unknown, from?: Partial<MainContext>): Promise<unknown>;
};
type Lab = { f: Fixture; host: LaneBHost; pty: FakePtyHost; chain: SignedOrgState[]; a: Device; device(id: string, options?: DeviceOptions): Promise<Device>; place(app: string, engine?: string, fields?: Record<string, unknown>): void };
/** `member`: whose device it is (A, the machine's owner, by default; B, a member who owns nothing there). */
type DeviceOptions = {
  link?: Partial<RemoteTiming>;
  adapter?: Partial<RemoteLaneBTiming>;
  member?: 'A' | 'B';
  budgets?: CommandBudgets /* P5 O7 M5a: the link's per-command budgets */;
  /** UX wave U6f: every caller an app page, of a person the roster says owns the machine (the adapter's two seams). */
  outside?: true;
};
/** P5 O7 M3: the endpoint's own seams (a forward's window), and the pty host's ring. */
type LabOptions = DeviceOptions & { endpoint?: Pick<StartOptions, 'subscriptions' | 'services' /* P5 O7 M5b: the machine's document host */>; ring?: number };

/** The endpoint with the suite's engine host and a pty host, and device `mac1` of its owner (A) up on it. */
async function lab(options: LabOptions = {}): Promise<Lab> {
  const host = new LaneBHost();
  const pty = new FakePtyHost(options.ring);
  const f = await startEndpoint(org, started, { limits: OPEN, host, pty, ...options.endpoint });
  host.attach(true); // lane B events available (mawsd's permanent link)
  const l = {
    f,
    host,
    pty,
    chain: [...f.chain],
    device: (id: string, o: DeviceOptions = {}) => device(l, id, o),
    // A session the machine's owners own, its record in the spine's index under `engine`.
    place: (app: string, engine = `eng-${app}`, fields: Record<string, unknown> = {}) => {
      f.spine.set(app, engine, { ...record(app, { engineSessionId: engine as never, directory: CHECKOUT, ...fields }) });
      f.records.set({ lane: 'B', session: engine, owners: ['@machine'] }, app);
    },
  } as Lab;
  l.a = await device(l, 'mac1', options);
  return l;
}

/** A device of A's listed on the machine's head, its link up, its adapter reached through `routeLaneB`. */
async function device(l: Lab, id: string, options: DeviceOptions): Promise<Device> {
  const { f } = l;
  const profile = mkdtempSync(join(tmpdir(), `maws-o7-lane-b-${id}-`));
  cleanups.push(() => rmSync(profile, { recursive: true, force: true }));
  const keys = await loadDeviceKeys(profile, { excludeFromBackup: async () => true });
  const [member, by] = options.member === 'B' ? [org.B, org.b1] : [org.A, org.a1];
  const mac = await endorsed(ORG, member, { device: { id, class: 'native-mac', keyStorage: 'software', channelPub: keys.channel.pub, stepUpPub: keys.stepUp.pub }, channel: keys.channel, stepUp: keys.stepUp }, by);
  const listed = await successor(l.chain.at(-1)!, [org.a1], (st) => void st.members.find((m) => m.id === member)!.devices.push(mac.device));
  await deliver(f, [listed]);
  l.chain.push(listed);
  return connect(l, id, keys, member, mac, options);
}

/** The app on the device: its org session under the device's keys, its link up, its adapter reached through `routeLaneB`. */
async function connect(l: Lab, id: string, keys: Awaited<ReturnType<typeof loadDeviceKeys>>, member: string, mac: Device['mac'], options: DeviceOptions): Promise<Device> {
  const { f } = l;
  const session = heldOrgSession();
  const confirmed: string[] = [];
  const signedIn: SignedIn = {
    identity: { org: ORG, member, device: id, clientClass: 'native-mac', channelKey: keys.channel, build: 'o7-m4', capabilities: [...DEVICE_CAPABILITIES] },
    view: watchedView(memoryOrgView({ chain: [...l.chain] }), () => session.changed()),
    // the harness's confirmation in place of the sheet and Touch ID (§P), the signature and its check real
    stepUp: createStepUp({ device: { org: ORG, device: id }, key: keys.stepUp, confirm: (prompt) => (confirmed.push(prompt.summary), harnessConfirmation({ MAWS_E2E: '1', MAWS_E2E_STEP_UP: 'accept' }, false)!(prompt)) }),
    hub: null,
  };
  session.set(signedIn);
  const carriers: Device['carriers'] = [];
  const direct = { dead: false };
  const link = createRemoteLink({
    machine: { ref: f.ref as MachineRef, name: 'mini' },
    session,
    records: { resolve: async () => ({ body: { org: ORG, machine: f.ref, addresses: ['ws://100.101.102.108:47830'], issued: iso(Date.now()) }, sig: { kid: 'k', alg: 'ES256', value: 'v' } }) as never, cached: async () => null },
    // The tailnet address, at the listener's loopback port in its place, while it lives.
    dialDirect: async (_url, timeoutMs) => {
      if (direct.dead) throw new Error('refused');
      const tap: Tap = { mute: false };
      const carrier = tapped(await dialDirect(`ws://127.0.0.1:${f.port()}`, timeoutMs), tap);
      carriers.push({ carrier, tap });
      return carrier;
    },
    openRelay: async () => {
      throw new Error('no hub');
    },
    timing: { DIRECT_BUCKET: OPEN.perSource, ...options.link },
    ...(options.budgets !== undefined && { budgets: options.budgets }),
    log: () => {},
  });
  cleanups.push(() => link.close());
  await until(() => link.state() === 'up', `${id}'s link up`, 10_000);

  const machine = f.ref as MachineRef;
  let tabs: unknown = null;
  const layoutListeners = new Set<(key: string) => void>();
  const remoteListeners = new Set<(machines: readonly MachineRef[]) => void>();
  const emitted: Emitted[] = [];
  const hear: Device['hear'] = new Set();
  const logs: string[] = [];
  const own: Emitted[] = [];
  const windows = new Map<string, ShownWindow>();
  const opened: string[] = [];
  const adapter = createRemoteLaneB({
    local: LOCAL,
    layout: { get: (key) => (key === 'main.tabs' ? tabs : null), onChange: (listener) => (layoutListeners.add(listener), () => void layoutListeners.delete(listener)) },
    remote: (ref) => (ref === machine ? link : null),
    onRemote: (listener) => (remoteListeners.add(listener), () => void remoteListeners.delete(listener)),
    emit: (to, name, payload) => {
      expect(to).toBe(machine);
      const checked = validateEventPayload(name, payload); // what emitFrom refuses, the suite refuses
      if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
      emitted.push({ name, payload: payload as Record<string, unknown> });
      for (const listener of [...hear]) listener(name, payload as never);
    },
    timing: { idleRetryMs: [50, 400], recordRetryMs: [50, 100], ...options.adapter },
    log: (line) => void logs.push(line),
    // P5 O7 M5b: the document bridge's channel, in memory (main mints a MessageChannelMain)
    docChannel: () => {
      const [port1, port2] = End.pair();
      return { port1, port2 } as never;
    },
    // P5 O7 M5c: main's own word to its windows, each page's window, and the URLs this device is asked to open
    emitOwn: (name, payload) => {
      const checked = validateEventPayload(name, payload);
      if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
      own.push({ name, payload: payload as Record<string, unknown> });
    },
    windowShown: (client) => windows.get(client.id) ?? null,
    openUrl: (url) => {
      opened.push(url);
      return { opened: true };
    },
    ...(options.outside === true && { isAppPage: () => true, owns: () => true }),
  });
  cleanups.push(() => adapter.stop());
  // The manager's path, as the RL2 link's `dispatch` takes it: the session a path-class read was made from as `call.session`
  const route = routeLaneB((_m, name, input, c) => dispatchOverLink(link, name, input, c.session), (ref) => (ref === machine ? link : null), adapter);
  const ctx: MainContext = { client: endableClientRef(`page-${id}`), target: machine };
  return {
    id,
    mac,
    link,
    adapter,
    emitted,
    hear,
    logs,
    carriers,
    direct,
    restart() {
      adapter.stop();
      link.close();
      return connect(l, id, keys, member, mac, options);
    },
    forward: (op, port) => (op === 'open' ? adapter.forward.open({ machine, port }) : adapter.forward.close({ machine, port })),
    roster() {
      for (const listener of [...remoteListeners]) listener([machine]);
    },
    tabs(...apps) {
      const list = apps.map((app) => ({ id: `session:${addressOf(machine, app as AppSessionId)}`, kind: 'session', appSessionId: addressOf(machine, app as AppSessionId), pinned: false }));
      tabs = { version: 3, current: NO_PROJECT, sets: { [NO_PROJECT]: { panes: [{ tabs: list, activeTabId: list[0]?.id ?? '' }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [] };
      for (const listener of layoutListeners) listener('main.tabs');
    },
    confirmed,
    own,
    opened,
    page(pageId, shown = true) {
      const window = shownWindow(shown);
      windows.set(pageId, window);
      const client = endableClientRef(pageId);
      cleanups.push(() => client.end());
      return { client, window };
    },
    route: (name, input, from) => route(machine, name as CommandName, input, { ...ctx, ...from }),
    async cmd(name, input, from) {
      const result = await route(machine, name as CommandName, input, { ...ctx, ...from });
      if (!result.ok) throw new Error(`${name}: ${result.error.code} ${result.error.message}`);
      return result.value;
    },
  };
}

/** A new head delivered to the endpoint as an admin's device carries it. */
async function deliver(f: Fixture, states: SignedOrgState[]): Promise<void> {
  const admin = await openRemote(f, org.a1, org.A);
  await admin.channel.send({ t: 'state', states, transitions: [] });
  const version = states.at(-1)!.state.version;
  await until(() => (f.endpoint.status().stateVersion ?? 0) >= version, 'the endpoint adopting the head');
  admin.channel.close('closed');
}

const of = (d: Device, name: EventName, app: string) => d.emitted.filter((e) => e.name === name && (e.payload.appSessionId ?? e.payload.address) === app).map((e) => e.payload);
const sessionOf = (d: Device, app: string) => of(d, 'remote.session', app).at(-1) as RemoteSession | undefined;
const eventsOf = (d: Device, app: string) => of(d, 'session.eventBatch', app).flatMap((p) => p.events as SessionEvent[]);
const itemsOf = (d: Device, app: string) => (of(d, 'attention.changed', app).at(-1)?.items as Array<{ request: { requestId: string } }> | undefined) ?? null;
const gapsOf = (d: Device, app: string) => of(d, 'remote.gap', app);
const ids = (events: SessionEvent[]) => events.map((e) => e.id);

/** The tab open and its stream live on the session's launch. */
async function opened(d: Device, app: string, launch: string): Promise<void> {
  d.tabs(app);
  // its record is a call of its own beside the stream (RW5), so either can come first
  await until(() => sessionOf(d, app)?.stream === 'live' && d.emitted.some((e) => e.name === 'session.changed' && (e.payload.record as { appId: string }).appId === app) && of(d, 'session.status', app).some((p) => (p.status as { launchId: string }).launchId === launch), `${app} live on ${d.id}`, 5000);
}

const MiB = 1024 * 1024;
type Events = { events: SessionEvent[]; lastSeq: number; complete: boolean; earlier?: string; historyUnavailable?: true; omitted?: unknown };
const repos: GitFixture[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) repo.dispose();
});

/** A git repository on this machine, standing in for the remote machine's checkout. */
async function gitRepo(): Promise<GitFixture> {
  const repo = await GitFixture.create();
  repos.push(repo);
  return repo;
}

/**
 * The machine's real checkout services behind the endpoint's spine (P5 O7 M4): files (with uploads) over each session's
 * record in the spine's index, and git, their changes the machine's own events, which the checkout feed carries.
 */
function checkoutServices(l: Lab, repo: GitFixture): FilesHandlers {
  const { f } = l;
  const recordOf = (id: string) => (f.spine.records.get(id) as SessionRecord | undefined) ?? null;
  const upload = createUpload({ sessions: { record: recordOf, intent: () => null } as never, roots: { record: () => {}, sweep: () => 0 }, git: createGitRunner({ env: repo.serviceEnv() }), log: () => {} });
  registerGitHandlers(new GitService({ env: repo.serviceEnv(), emit: (change) => f.host.emitMachine('git.changed', change) }), f.spine.bus as never);
  // 2026-11-06: the endpoint's bounds learn a root's repository from the worktree list (rev-parse, no status scan)
  registerWorktreeHandlers(new WorktreeService({ git: createGitRunner({ env: repo.serviceEnv() }), holders: { dispatch: () => Promise.reject(new Error('no holders here')), sessions: { list: () => [] } } as never }), f.spine.bus as never);
  const files = registerFilesHandlers((id) => recordOf(id), {
    bus: f.spine.bus as never,
    emit: (payload) => f.host.emitMachine('files.changed', payload),
    port: { openExternal: async () => ({ opened: false, message: null }), reveal: async () => ({ revealed: false }) } as never,
    env: repo.serviceEnv(),
    upload,
  });
  cleanups.push(() => files.dispose());
  return files;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

describe('remote lane B over a real link', { timeout: 30_000 }, () => {
  it('builds only acts the endpoint offers, each as the act its row names', () => {
    for (const name of ENGINE_HOST_ACTS) expect([name, OFFERS.commands[name]]).toMatchObject([name, { kind: 'act', executor: 'engine-host' }]);
    for (const name of MACHINE_ACTS) expect([name, OFFERS.commands[name]]).toMatchObject([name, { kind: 'act', executor: 'machine' }]);
    for (const name of PTY_ACTS) expect([name, OFFERS.commands[name]]).toMatchObject([name, { kind: 'act', executor: 'pty-host' }]); // P5 O7 M3
    expect(OFFERS.commands['forward.open']).toMatchObject({ kind: 'act', executor: 'endpoint' });
    // The substitutes' reads, as calls.
    for (const name of ['session.pendingRequest', 'session.listModels']) expect([name, OFFERS.commands[name]]).toMatchObject([name, { kind: 'call' }]);
  });

  // RW5: a made-up session of the machine opened by a window here, whatever comes between (test/support/launch-window.ts)
  // RW10 G13: and one longer than a first answer, held from a place on, whose older part the window pages back
  it.each([['', 6, {}], [' of a long launch', 5, { acts: 900, huge: 9000 }]] as const)('tells a window the launch once and in order, whenever it asks, through channels cut, an engine host lost, an older one or another build for a while, and a new launch; the machine is asked for no launch of it by the window%s', async (_, seeds, size) => {
    const told: LaunchWindow['heard'][] = [];
    for (let seed = 1; seed <= seeds; seed += 1) {
      const l = await lab({ link: { BACKOFF_MS: [0, 20] } });
      // This generated launch has no side threads. An unhandled app-row read
      // is a failure, not permission to mark the final page complete.
      l.f.spine.handle('session.appEvents', () => ({ events: [] }));
      const { engineHostLists } = l.f.services;
      l.f.services.engineHostLists = (capability) => (capability === ENGINE_OPENING_CAPABILITY ? l.host.light : capability === ENGINE_FIRST_ANSWER_CAPABILITY ? l.host.light && l.host.firsts : engineHostLists(capability));
      const s = l.host.add('app-1');
      // more than one message holds, so a channel cut can cut it too
      s.catalog = { ...s.catalog, terminalSlashCommands: Array.from({ length: 1200 }, (_, i) => `${i}`.padEnd(1024, 'x')) };
      l.place('app-1');
      l.a.tabs('app-1');
      const window = new LaunchWindow('app-1', (name, input) => l.a.route(name, input), (listener) => (l.a.hear.add(listener), () => l.a.hear.delete(listener)));
      told.push(window.heard);
      let older = false;
      await playLaunch(seed, { launchId: () => l.host.session('app-1').launchId, write: (events, cut) => l.host.write('app-1', events, cut), relaunch: () => void l.host.relaunch('app-1') }, window, [
        () => l.a.carriers.at(-1)!.carrier.close('dropped'),
        () => { // and once more while the next one opens the session
          const { length } = l.a.carriers;
          l.a.carriers.at(-1)!.carrier.close('dropped');
          void until(() => l.a.carriers.length > length, 'the next channel').then(() => setTimeout(() => l.a.carriers.at(-1)!.carrier.close('dropped'), 2 + (seed % 4) * 4), () => {}); // the run is over
        },
        () => l.host.upstream(false),
        () => l.host.upstream(true),
        () => l.host.upstream(true),
        () => {
          older = true;
          l.host.light = !l.host.light;
          l.host.upstream(false);
          l.host.upstream(true);
        },
        () => {
          l.host.firsts = !l.host.firsts;
          l.host.build = `build-${seed}-${l.host.calls.length}`;
          l.host.upstream(false);
          l.host.upstream(true);
        },
      ], () => {
        l.host.light = l.host.firsts = true;
        l.host.upstream(false);
        l.host.upstream(true);
      }, size);
      if (!older) expect(l.host.calls.filter(({ name }) => name === 'session.events'), `seed ${seed}`).toEqual([]);
      cleanups.splice(0).reverse().forEach((cleanup) => cleanup());
      await stopAll(started);
    }
    for (const way of ['light', 'acts' in size ? 'parts' : 'tails'] as const) expect(told.reduce((sum, heard) => sum + heard[way], 0), way).toBeGreaterThan(0);
  }, 120_000);

  it('opens a session from its tab: the record and the stream from the launch’s first event, each event at the host’s cursor, then live; the pane’s reads through the manager’s path', async () => {
    const l = await lab();
    const s = l.host.add('app-1');
    l.place('app-1');
    const before = [...l.host.row('app-1', 3), ...l.host.row('app-1', 1)];
    await opened(l.a, 'app-1', s.launchId);
    expect(l.a.emitted.find((e) => e.name === 'session.changed')!.payload).toMatchObject({ record: { appId: 'app-1', engineSessionId: 'eng-app-1' }, cause: 'live' });
    expect(sessionOf(l.a, 'app-1')).toMatchObject({ link: { state: 'up', carrier: 'direct', refusal: null, member: org.A }, stream: 'live', reason: null, controls: { send: { available: true } } });
    await until(() => eventsOf(l.a, 'app-1').length === 4, 'the launch’s events');
    // A live row cut into two batches by the host.
    const live = l.host.row('app-1', 3, { cut: [1] });
    await until(() => eventsOf(l.a, 'app-1').length === 7, 'the live row');
    expect(ids(eventsOf(l.a, 'app-1'))).toEqual(ids([...before, ...live]));
    expect(gapsOf(l.a, 'app-1')).toEqual([]);

    // The pane's reads, which the adapter leaves to the manager's path: on the same link, as calls.
    expect(await l.a.cmd('session.get', { appSessionId: 'app-1' })).toMatchObject({ appId: 'app-1', directory: CHECKOUT });
    expect(await l.a.cmd('session.status', { appSessionId: 'app-1' })).toMatchObject({ launchId: s.launchId, engineSessionId: 'eng-app-1' });
    expect(ids(((await l.a.cmd('session.events', { appSessionId: 'app-1', afterSeq: null, limit: 100 })) as { events: SessionEvent[] }).events)).toEqual(ids([...before, ...live]));
  });

  it('opens a released session (a record, no host row): its history read, its stream idle, then resumed by a send’s acquire and streaming the new launch', async () => {
    const l = await lab();
    const old = l.host.add('app-r', 'eng-r');
    const history = l.host.row('app-r', 2, { live: false });
    l.host.stored.set('app-r', history);
    l.host.sessions.delete('app-r'); // released as idle: the state file stays, the host row goes
    l.place('app-r', 'eng-r');
    l.a.tabs('app-r');
    await until(() => sessionOf(l.a, 'app-r')?.stream === 'idle', 'the stream ended unavailable: not live');
    expect(sessionOf(l.a, 'app-r')).toMatchObject({ stream: 'idle', reason: null, controls: { send: { available: true } } });
    expect(ids(((await l.a.cmd('session.events', { appSessionId: 'app-r', afterSeq: null, limit: 100 })) as { events: SessionEvent[] }).events)).toEqual(ids(history));

    // A send resumes it under its own id (`session.send.waking`, RW10 G2), and goes to the new launch.
    expect(await l.a.cmd('session.send', { appSessionId: 'app-r', content: 'wake up' })).toEqual({ messageUuid: null, disposition: 'queued', queueId: 'q1' });
    expect(l.f.spine.acquired).toEqual(['app-r']);
    const resumed = l.host.session('app-r').launchId;
    expect(resumed).not.toBe(old.launchId);
    expect(l.host.runs).toEqual([{ appSessionId: 'app-r', content: 'wake up', launchId: resumed }]);
    await until(() => sessionOf(l.a, 'app-r')?.stream === 'live', 'the new launch’s stream');
    // The send's row streams on the new launch.
    await until(() => eventsOf(l.a, 'app-r').some((e) => e.id.startsWith(`app-r:${resumed}:1:`)), 'the new launch’s first row');
  });

  it('runs a send once across a forced drop, answering only at its outcome', async () => {
    const l = await lab();
    const s = l.host.add('app-1');
    l.place('app-1');
    await opened(l.a, 'app-1', s.launchId);
    l.a.carriers.at(-1)!.tap.mute = true; // nothing the endpoint says reaches the link: no ack, no done
    let answered = false;
    const sending = l.a.cmd('session.send', { appSessionId: 'app-1', content: 'once' }).finally(() => (answered = true));
    await until(() => l.host.runs.length === 1, 'the send run on the host');
    await sleep(200);
    expect(answered).toBe(false);
    l.a.carriers.at(-1)!.carrier.close('dropped');
    expect(await sending).toEqual({ messageUuid: null, disposition: 'queued', queueId: 'q1' });
    expect(l.host.runs).toHaveLength(1);
  });

  // ---- P5 O7 M4 ------------------------------------------------------------------------------------------------------

  it('does not finish a staged save after a handoff between the final rank check and the write', async () => {
    const l = await lab();
    const repo = await gitRepo();
    l.place('app-r', 'eng-r', { directory: repo.root });
    checkoutServices(l, repo);
    const path = repo.path('notes.txt');
    writeFileSync(path, 'old');
    const write = l.f.spine.handlers.get('files.writePart')!;
    let handed = false;
    l.f.spine.handle('files.writePart', (input, context) => {
      if ((input as { part: { offset: number } }).part.offset === 4 * MiB) {
        handed = true;
        l.f.spine.set('app-r', 'other', { ...l.f.spine.records.get('app-r')!, engineSessionId: 'other' });
      }
      return write(input, context);
    });
    const result = await l.a.cmd('files.write', { appSessionId: 'app-r', path, content: 'a'.repeat(5 * MiB), expectedHash: sha256('old') }).catch(() => null);
    expect(handed).toBe(true);
    expect(result).not.toMatchObject({ status: 'ok' });
    expect(readFileSync(path, 'utf8') === 'old').toBe(true);
  });

  it('saves over 4 MiB across a cut, by offset, without changing the file before the last part', async () => {
    const l = await lab();
    const repo = await gitRepo();
    l.place('app-r', 'eng-r', { directory: repo.root });
    checkoutServices(l, repo);
    const path = repo.path('notes.txt');
    writeFileSync(path, 'old');
    const write = l.f.spine.handlers.get('files.writePart')!;
    const offsets: number[] = [];
    l.f.spine.handle('files.writePart', async (input, context) => {
      offsets.push((input as { part: { offset: number } }).part.offset);
      expect(readFileSync(path, 'utf8')).toBe('old');
      const answer = await write(input, context);
      if (offsets.length === 1) {
        const { carrier, tap } = l.a.carriers.at(-1)!;
        tap.mute = true;
        setTimeout(() => carrier.close('dropped'), 20);
      }
      return answer;
    });
    const content = 'a'.repeat(2 * MiB - 1) + '한글'.repeat(500_000);
    const input = { appSessionId: 'app-r', path, content, expectedHash: sha256('old') };
    expect(await l.a.cmd('files.write', input)).toEqual({ status: 'ok', hash: sha256(content) });
    expect(offsets).toEqual([0, 2 * MiB, 4 * MiB]);
    expect(readFileSync(path, 'utf8') === content).toBe(true);
    expect(l.a.carriers.length).toBeGreaterThan(1);
  });

  it('uploads a 5 MiB file in three parts, each its own act, across a forced drop, writing it once', async () => {
    const l = await lab();
    const repo = await gitRepo();
    l.host.add('app-1');
    l.place('app-1', undefined, { directory: repo.root });
    checkoutServices(l, repo);
    // The second part runs on the machine, then its answer is lost and its channel cut.
    let cut = 0;
    const upload = l.f.spine.handlers.get('files.upload')!;
    l.f.spine.handle('files.upload', async (input, context) => {
      const answer = await upload(input, context);
      if ((input as FilesUploadInput).part?.index === 1 && cut++ === 0) {
        const { carrier, tap } = l.a.carriers.at(-1)!;
        tap.mute = true;
        setTimeout(() => carrier.close('dropped'), 20);
      }
      return answer;
    });
    const bytes = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(5 * MiB - 9)]);
    const answer = (await l.a.cmd('files.upload', { appSessionId: 'app-1', files: [{ name: 'spec.pdf', bytes: bytes.toString('base64') }] })) as FilesUploadOutput;
    expect(cut).toBe(1);
    expect(l.a.carriers.length).toBeGreaterThan(1); // the rest went on the next channel
    if (answer.status !== 'ok') throw new Error(`refused: ${answer.reason}`);
    expect(answer.paths).toHaveLength(1);
    expect(relative(join(repo.root, '.claude', 'desk-uploads', 'app-1'), answer.paths[0])).not.toMatch(/^\.\./);
    expect(readFileSync(answer.paths[0]).equals(bytes)).toBe(true);
    // each part ran once: the lost one's resend answered from the machine's ledger, under its own opId
    expect(l.f.spine.claimed.filter((c) => c.name === 'files.upload').map((c) => (c.input as FilesUploadInput).part)).toEqual([0, 1, 2].map((index) => ({ upload: expect.any(String), index, last: index === 2 })));
    expect(new Set(l.f.spine.claimed.map((c) => c.op?.opId)).size).toBe(3);
    expect(of(l.a, 'remote.upload', 'app-1').map((p) => p.sent)).toEqual([0, 1, 2, 3]);
  });

  // M4's milestone review: a read whose answer the channel can't carry (an image the viewer reads whole, base64 past
  // 4 MiB) crosses as ranged reads, assembled into the one answer the renderer asked for.
  it('reads a 6 MiB image whole over the channel in pages, byte for byte', async () => {
    const l = await lab();
    const repo = await gitRepo();
    l.place('app-r', 'eng-r', { directory: repo.root });
    checkoutServices(l, repo);
    const bytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(6 * MiB - 8)]);
    writeFileSync(repo.path('shot.png'), bytes);
    const opening = l.host.calls.length;
    const read = (await l.a.cmd('files.read', { appSessionId: 'app-r', path: repo.path('shot.png'), offset: 0, length: 8 * MiB })) as FilesReadOutput;
    expect(read).toMatchObject({ encoding: 'base64', bytes: bytes.length, offset: 0, length: bytes.length, truncated: false, mime: 'image/png', hash: null });
    expect(Buffer.from(read.content, 'base64').equals(bytes)).toBe(true);
    const pages = l.host.calls.slice(opening).filter((c) => c.name === 'files.read');
    expect(pages.length).toBeGreaterThan(2); // refused whole, then ranged
  });

  it('re-reads a text file whose escaped answer is past 4 MiB with its hash over the channel in pages, the hash the whole file’s (the editor’s conflict re-read)', async () => {
    const l = await lab();
    const repo = await gitRepo();
    l.place('app-r', 'eng-r', { directory: repo.root });
    checkoutServices(l, repo);
    const text = Array.from({ length: 6 * 1024 }, (_, i) => `${String(i).padStart(6, '0')} ${'é"\\'.repeat(200)}`.slice(0, 1023)).join('\n');
    writeFileSync(repo.path('big.md'), text);
    const read = (await l.a.cmd('files.read', { appSessionId: 'app-r', path: repo.path('big.md'), offset: 0, length: 8 * MiB, hash: true })) as FilesReadOutput;
    expect(read).toMatchObject({ encoding: 'utf8', offset: 0, truncated: false, hash: sha256(text), utf8: true });
    expect(read.content).toBe(text);
    expect(read.length).toBe(Buffer.byteLength(text));
  });

  it('opens a parked session whose newest window, and an older page, are each over 4 MiB with paged rows and a working cursor, never the bar (acceptance 12)', async () => {
    const l = await lab();
    const s = l.host.add('app-p');
    // The transcript the engine host reads from disk: its events carry no seq. Fourteen of 700 KiB, about 9.6 MiB.
    const history = Array.from({ length: 14 }, (_, i) => ({ ...l.host.event(s, i + 1, 0, { kind: 'note', text: `${i + 1}:${'p'.repeat(700 * 1024)}` }), id: `app-p:disk:${i + 1}`, seq: null }) as unknown as SessionEvent);
    l.host.stored.set('app-p', history);
    l.host.sessions.delete('app-p');
    l.place('app-p');
    l.a.tabs('app-p');
    await until(() => sessionOf(l.a, 'app-p')?.stream === 'idle', 'the parked session open');
    expect(utf8(history)).toBeGreaterThan(4 * MiB); // the newest window, unbounded, is past the channel

    const newest = (await l.a.cmd('session.events', { appSessionId: 'app-p', afterSeq: null, limit: null })) as Events;
    expect(newest.historyUnavailable).toBeUndefined();
    expect(newest.events.at(-1)!.id).toBe(history.at(-1)!.id);
    expect(newest.earlier).toBe(newest.events[0].id);
    const first = history.findIndex((e) => e.id === newest.events[0].id);
    expect(utf8(history.slice(0, first))).toBeGreaterThan(4 * MiB); // and so is the page before it
    const pages = [newest.events];
    for (let cursor = newest.earlier; cursor !== undefined; ) {
      const older = (await l.a.cmd('session.events', { appSessionId: 'app-p', afterSeq: null, limit: null, before: cursor })) as Events;
      expect(older.events.length).toBeGreaterThan(0);
      expect(older.historyUnavailable).toBeUndefined();
      pages.unshift(older.events);
      cursor = older.earlier;
    }
    expect(pages.length).toBeGreaterThan(2);
    expect(ids(pages.flat())).toEqual(ids(history));
    expect(of(l.a, 'remote.historyTooLarge', 'app-p')).toEqual([]);
    expect(gapsOf(l.a, 'app-p')).toEqual([]);
    expect(l.host.calls.filter((c) => c.name === 'session.events').every((c) => (c.input as { maxBytes?: number }).maxBytes !== undefined)).toBe(true);
  });

  it('hydrates a live launch over 4 MiB in budgeted pages, a row alone past the budget a gap at its place', async () => {
    const l = await lab();
    const s = l.host.add('app-1');
    l.place('app-1');
    const small = l.host.row('app-1', 2);
    await opened(l.a, 'app-1', s.launchId);
    const big = (bytes: number) => {
      const row = [l.host.event(s, s.rows.length + 1, 0, { kind: 'note', text: 'x'.repeat(bytes) })];
      s.rows.push(row);
      return row;
    };
    const fits = [big(1.5 * MiB), big(1.5 * MiB), big(1.5 * MiB)];
    const huge = big(5 * MiB);
    // The machine's stream catch-up reads its own engine host in process (stream-catchup.ts); only the command's reads cross.
    const opening = l.host.calls.length;
    const answer = (await l.a.cmd('session.events', { appSessionId: 'app-1', afterSeq: null, limit: null })) as Events;
    expect(ids(answer.events)).toEqual(ids([...small, ...fits.flat()]));
    // Reaching the last row doesn't prove full coverage: the relay reader didn't get the gap's contents.
    expect(answer).toMatchObject({ lastSeq: huge[0].seq, complete: false });
    expect(answer.historyUnavailable).toBeUndefined();
    expect(gapsOf(l.a, 'app-1')).toEqual([{ appSessionId: 'app-1', launchId: s.launchId, at: { seq: huge[0].seq } }]);
    const asked = l.host.calls.slice(opening).filter((c) => c.name === 'session.events').map((c) => c.input as { limit: number | null; maxBytes?: number });
    expect(asked.length).toBeGreaterThan(2);
    expect(asked.every((a) => a.maxBytes !== undefined && a.limit === null)).toBe(true);
  });

  // ---- The UX wave U5b-2 (M8; docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md §D, Decision Log
  // 33 and 35): the branch read, the commit read and the working-tree read, the device half and the endpoint half joined
  // by the capability's name and the rows' names alone, proven together through the real link and the real offer table.

  it('asks the three git reads of a session there: each arrives at the machine’s endpoint naming the session, and answers what its git reads in the checkout', async () => {
    const l = await lab();
    const repo = await gitRepo();
    await repo.git('checkout', '-q', '-b', 'feature');
    await repo.write('parser.ts', 'export const parse = 1;\n');
    await repo.git('add', 'parser.ts');
    await repo.git('commit', '-q', '-m', 'Add the parser');
    await repo.write('notes.md', 'one\ntwo\nthree\n'); // a new file, three lines
    const head = (await repo.git('rev-parse', 'HEAD')).trim();
    const mergeBase = (await repo.git('rev-parse', 'main')).trim();
    l.host.add('app-1');
    l.place('app-1', undefined, { directory: repo.root });
    checkoutServices(l, repo);
    expect(l.a.link.peerCapabilities()).toContain('rl2.git-reads');
    const from = { session: 'app-1' as AppSessionId };
    const arrived = (name: string) => l.host.calls.filter((c) => c.owner === 'machine' && c.name === name);

    const branch = await l.a.route('git.branchCommits', { directory: repo.root, limit: 50 }, from);
    expect(branch).toMatchObject({ ok: true, value: { base: { ref: 'main', mergeBase }, upstream: null, commits: [{ sha: head, subject: 'Add the parser', pushed: false }], counts: { all: 1 }, behind: 0 } });
    const diff = await l.a.route('git.commitDiff', { directory: repo.root, commit: head }, from);
    expect(diff).toMatchObject({ ok: true, value: { commit: { sha: head }, onHead: true, files: [{ path: 'parser.ts', insertions: 1 }] } });
    const since = await l.a.route('git.changesSince', { directory: repo.root, against: mergeBase }, from);
    expect(since).toMatchObject({ ok: true, value: { files: [{ path: 'parser.ts', insertions: 1 }], untracked: [{ path: 'notes.md', insertions: 3, binary: false }] } });
    for (const name of ['git.branchCommits', 'git.commitDiff', 'git.changesSince']) expect([name, arrived(name)]).toMatchObject([name, [{ name }]]);

    // the session is what admits them there: the same read naming none is the checkout rule's `no-target`, unread
    const before = arrived('git.commitDiff').length;
    expect(await l.a.route('git.commitDiff', { directory: repo.root, commit: head }, {})).toMatchObject({ ok: false, error: { code: 'internal', issues: { refusal: 'no-target' } } });
    expect(arrived('git.commitDiff')).toHaveLength(before);
  });

  // ---- P5 O7 M3: terminals and forwarded ports ----------------------------------------------------------------------

  it('spawns a shell as a member with a `shell` grant, types into it and reads it back across a forced drop: nothing repeated, nothing lost, no second prompt', async () => {
    const l = await lab();
    expect(await grantRights(l.f, org.B, ['shell'])).toContain('shell');
    const b = await l.device('macb', { member: 'B' });
    const { ptyId } = (await b.cmd('pty.spawn', SPAWN)) as { ptyId: string };
    expect(b.confirmed).toHaveLength(1); // the spawn, at the sheet
    l.pty.emit(ptyId, 'prompt$ ');
    await until(() => screen(b, ptyId) === 'prompt$ ', 'the prompt');
    await b.cmd('pty.write', { ptyId, data: 'ls\r' });
    await until(() => typed(l, ptyId) === 'ls\r', 'the keystrokes');
    l.pty.emit(ptyId, 'ls\r\nfile\r\nprompt$ ');
    await until(() => screen(b, ptyId).endsWith('file\r\nprompt$ '), 'the echo');

    b.carriers.at(-1)!.carrier.close('dropped');
    // typed and printed while the channel is away
    await b.cmd('pty.write', { ptyId, data: 'pwd\r' });
    l.pty.emit(ptyId, 'pwd\r\n/work\r\n');
    await until(() => typed(l, ptyId) === 'ls\rpwd\r' && screen(b, ptyId).endsWith('/work\r\n'), 'the terminal on the next channel', 10_000);
    expect(b.carriers.length).toBeGreaterThan(1);
    expect(screen(b, ptyId)).toBe('prompt$ ls\r\nfile\r\nprompt$ pwd\r\n/work\r\n');
    await sleep(100);
    expect(typed(l, ptyId)).toBe('ls\rpwd\r'); // nothing written twice
    expect(b.confirmed).toHaveLength(1); // the stream opened again under the spawn's act
    expect(l.pty.runs).toEqual(['pty.spawn']);
  });

  it('types from a new app run under the same device keys without its first keystrokes dropped, restoring from the ring’s start', async () => {
    const l = await lab();
    const { ptyId } = (await l.a.cmd('pty.spawn', SPAWN)) as { ptyId: string };
    await l.a.cmd('pty.write', { ptyId, data: 'one\r' });
    await until(() => typed(l, ptyId) === 'one\r', 'the first run’s keystrokes');
    l.pty.emit(ptyId, 'one\r\n');
    const a2 = await l.a.restart();
    expect(await a2.cmd('pty.listFor', { appSessionId: 'app-1' })).toMatchObject({ ptys: [{ ptyId, label: 't1' }] });
    const attached = (await a2.cmd('pty.attach', { ptyId })) as PtyAttach;
    expect(attached).toMatchObject({ checkpoint: null, replayFrom: 0, nextOffset: 5, info: { ptyId, alive: true } });
    expect(Buffer.from(attached.replay).toString()).toBe('one\r\n');
    await a2.cmd('pty.write', { ptyId, data: 'two\r' }); // as long as the first run's: each run's input counts from zero
    await until(() => typed(l, ptyId) === 'one\rtwo\r', 'the new run’s keystrokes');
  });

  it('re-attaches a reloaded page (a new registry) from the adapter’s checkpoint and the ring past it, whatever the machine’s own viewer checkpointed', async () => {
    const l = await lab();
    const { ptyId } = (await l.a.cmd('pty.spawn', SPAWN)) as { ptyId: string };
    l.pty.emit(ptyId, 'hello world\r\n');
    await until(() => screen(l.a, ptyId) === 'hello world\r\n', 'the output');
    await l.a.cmd('pty.ack', { ptyId, offset: 13 });
    await l.a.cmd('pty.checkpoint', { ptyId, offset: 6, state: 'SCREEN@6' });
    l.pty.checkpoint(ptyId, 13); // the machine's own app checkpointed further
    l.pty.emit(ptyId, 'again');
    // The reload: the new page lists the session's terminals and attaches.
    expect(await l.a.cmd('pty.listFor', { appSessionId: 'app-1' })).toMatchObject({ ptys: [{ ptyId }] });
    const attached = (await l.a.cmd('pty.attach', { ptyId })) as PtyAttach;
    expect(attached).toMatchObject({ checkpoint: { offset: 6, state: 'SCREEN@6' }, replayFrom: 6, nextOffset: 18 });
    expect(Buffer.from(attached.replay).toString()).toBe('world\r\nagain');
    const said = ptyChunks(l.a, ptyId).length;
    l.pty.emit(ptyId, 'live');
    await until(() => ptyChunks(l.a, ptyId).length > said, 'live output after the attach');
    expect(ptyChunks(l.a, ptyId).slice(said).map((c) => [c.offset, Buffer.from(c.data).toString()])).toEqual([[18, 'live']]);
  });

  it('opens a terminal’s stream refused `unavailable` again on the backoff, resending the input the machine hadn’t taken', async () => {
    const l = await lab({ adapter: { streamRetryMs: [50, 200] } });
    const { ptyId } = (await l.a.cmd('pty.spawn', SPAWN)) as { ptyId: string };
    l.pty.emit(ptyId, 'a');
    await until(() => screen(l.a, ptyId) === 'a', 'the stream open');
    // the pty host's ledger can't answer for a while: a reopen is refused `unavailable`
    let ledgerDown = true;
    let refused = 0;
    const dispatch = l.pty.dispatch.bind(l.pty);
    l.pty.dispatch = async (name, input) => {
      if (!ledgerDown || name !== 'pty.opQuery') return dispatch(name, input);
      refused += 1;
      return { t: 'res', id: 'pty', ok: false, error: { code: 'host_unavailable', message: 'down' } };
    };
    l.a.carriers.at(-1)!.carrier.close('dropped');
    await l.a.cmd('pty.write', { ptyId, data: 'typed while away' });
    l.pty.emit(ptyId, 'b');
    await until(() => refused >= 2, 'two refused opens', 10_000);
    ledgerDown = false;
    await until(() => screen(l.a, ptyId) === 'ab' && typed(l, ptyId) === 'typed while away', 'the stream open again', 10_000);
    await sleep(100);
    expect(typed(l, ptyId)).toBe('typed while away');
  });

  // RW9 F5 (docs/protocol/folder-binding.md, "Terminals")
  describe('a terminal in a folder before any chat runs there', () => {
    const CHAT = 'chat-before-1';
    async function there() {
      const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'maws-f5-home-')));
      cleanups.push(() => rmSync(home, { recursive: true, force: true }));
      mkdirSync(join(home, 'site'));
      const where = { home, platform: 'darwin' as const };
      const l = await lab({ endpoint: { setup: where } as never });
      const bindings = new FolderBindings({ machine: l.f.ref, where, homes: () => [home], projects: () => [], own: () => [] });
      cleanups.push(() => void bindings.dispose());
      registerFolderHandlers({ bus: { ...l.f.spine.bus, onEmitted: () => () => undefined } as never, bindings, files: {} as never, git: { onPass: () => () => undefined } as never });
      const { binding } = (await l.a.cmd('folder.open', { path: '~/site' })) as { binding: string };
      const start = (label = 't1') => l.a.cmd('pty.spawnIn', { binding, chat: CHAT, label, cols: 80, rows: 24 }) as Promise<{ status: string; ptyId: string; reason?: string }>;
      return { l, site: join(home, 'site'), start };
    }

    it('is typed into and read across a cut link, and after it became the session’s: the same bytes, each once, under the one act', async () => {
      const { l, site, start } = await there();
      const { ptyId, ...rest } = await start();
      expect(rest).toEqual({ status: 'started', pid: expect.any(Number), cwd: site });
      l.pty.emit(ptyId, '$ ');
      await until(() => screen(l.a, ptyId) === '$ ', 'the prompt');
      l.a.carriers.at(-1)!.carrier.close('dropped');
      await l.a.cmd('pty.write', { ptyId, data: 'one\r' });
      l.pty.emit(ptyId, 'one\r\n');
      await until(() => typed(l, ptyId) === 'one\r' && screen(l.a, ptyId) === '$ one\r\n', 'the terminal on the next channel', 10_000);
      expect(await l.a.cmd('pty.handOver', { chat: CHAT, appSessionId: 'app-1' })).toEqual({ ptys: [ptyId] });
      await l.a.cmd('pty.write', { ptyId, data: 'two\r' });
      l.pty.emit(ptyId, 'two\r\n');
      await until(() => typed(l, ptyId) === 'one\rtwo\r' && screen(l.a, ptyId).endsWith('two\r\n'), 'the same terminal as the session’s');
      expect(screen(l.a, ptyId)).toBe('$ one\r\ntwo\r\n');
      expect(l.a.emitted.filter((e) => e.name === 'pty.exit')).toEqual([]);
      expect(l.pty.runs).toEqual(['pty.spawnIn']); // neither attached to again nor started again
      expect(await l.a.cmd('pty.listFor', { appSessionId: 'app-1' })).toMatchObject({ ptys: [{ ptyId, label: 't1' }] });
    });

    it('is found by its chat in an app started anew, its output and what is typed going on', async () => {
      const { l, start } = await there();
      const { ptyId } = await start();
      l.pty.emit(ptyId, 'serving on 5173\r\n');
      await until(() => screen(l.a, ptyId) !== '', 'its output');
      const a2 = await l.a.restart();
      expect(await a2.cmd('pty.listBefore', { chat: CHAT })).toMatchObject({ ptys: [{ ptyId, label: 't1', appSessionId: null, alive: true }] });
      const attached = (await a2.cmd('pty.attach', { ptyId })) as PtyAttach;
      expect(attached.info).toMatchObject({ ptyId, appSessionId: CHAT }); // this app's own word for the chat, no session of the machine's
      expect(Buffer.from(attached.replay).toString()).toBe('serving on 5173\r\n');
      await a2.cmd('pty.write', { ptyId, data: 'q' });
      await until(() => typed(l, ptyId) === 'q', 'the key');
    });

    it('starts nothing where another folder is by now, and says which it was', async () => {
      const { l, site, start } = await there();
      renameSync(site, `${site}.was`);
      mkdirSync(site);
      expect(await start()).toEqual({ status: 'refused', reason: 'replaced' });
      expect(l.pty.ptys.size).toBe(0);
    });
  });

  it('says a pty’s exit with its status once its output is in', async () => {
    const l = await lab();
    const { ptyId } = (await l.a.cmd('pty.spawn', SPAWN)) as { ptyId: string };
    l.pty.emit(ptyId, 'bye\r\n');
    await until(() => screen(l.a, ptyId) === 'bye\r\n', 'the output');
    l.pty.exit(ptyId);
    await until(() => l.a.emitted.some((e) => e.name === 'pty.exit'), 'the exit');
    expect(l.a.emitted.filter((e) => e.name === 'pty.exit').map((e) => e.payload)).toEqual([{ ptyId, exitCode: 0, signal: null }]);
  });

  it('opens a stream the endpoint closed `behind` again from its last offset once the renderer has taken what it was given; what the ring no longer holds is a gap', async () => {
    const l = await lab();
    const { ptyId } = (await l.a.cmd('pty.spawn', SPAWN)) as { ptyId: string };
    l.pty.emit(ptyId, 'ready');
    await until(() => screen(l.a, ptyId) === 'ready', 'the stream open');
    const flood = randomBytes(MiB + 600 * 1024);
    for (let i = 0; i < flood.byteLength; i += 64 * 1024) l.pty.emit(ptyId, flood.subarray(i, i + 64 * 1024));
    await until(() => l.a.logs.some((line) => line.includes(`terminal ${ptyId} on mini: behind`)), 'the endpoint closing the stream behind', 10_000);
    const saidBytes = () => ptyChunks(l.a, ptyId).reduce((n, c) => n + c.data.byteLength, 0);
    const said = saidBytes(); // within the stream's credit, which the renderer hasn't given back
    expect(said).toBeLessThanOrEqual(MiB);
    await sleep(150);
    expect(saidBytes()).toBe(said); // not opened again until the renderer takes what it was given
    await l.a.cmd('pty.ack', { ptyId, offset: said });
    const total = 5 + flood.byteLength;
    await until(() => ptyChunks(l.a, ptyId).at(-1)!.offset + ptyChunks(l.a, ptyId).at(-1)!.data.byteLength === total, 'the rest from the ring', 10_000);
    const after = ptyChunks(l.a, ptyId).filter((c) => c.offset >= said);
    const ringStart = total - 512 * 1024;
    expect(after[0].offset).toBe(ringStart); // the gap the renderer draws as lost output
    expect(Buffer.concat(after.map((c) => c.data))).toEqual(flood.subarray(ringStart - 5));
  });

  it('serves a fetch through a forwarded port, again after a forced drop with no new act within the window, and with one new act (one more confirmation for a non-owner) past it', async () => {
    const l = await lab({ endpoint: { subscriptions: { resumeMs: 400 } } });
    const server = await httpServer();
    expect(await grantRights(l.f, org.B, ['shell'])).toContain('shell');
    const b = await l.device('macb', { member: 'B', link: { BACKOFF_MS: [0, 100, 100] } });
    const opened = await b.forward('open', server.port);
    if (!opened.ok) throw new Error(`refused: ${opened.error.message}`);
    const { localPort } = opened.value as { localPort: number };
    expect(await get(localPort, '/one')).toBe('hello from /one');
    expect(b.confirmed).toHaveLength(1);
    expect(await b.forward('open', server.port)).toEqual({ ok: true, value: { localPort } }); // kept: no act

    // A drop within the window: the forward is named again on the next channel. A request made at the drop's instant may
    // be reset (§N), so the fetch waits for the next channel.
    let channel = b.link.peerCapabilities();
    b.carriers.at(-1)!.carrier.close('dropped');
    await onNewChannel(b, channel);
    expect(await get(localPort, '/two')).toBe('hello from /two');
    expect(b.confirmed).toHaveLength(1);

    // A drop past it: the endpoint forgot the forward; one fresh act.
    channel = b.link.peerCapabilities();
    b.direct.dead = true;
    b.carriers.at(-1)!.carrier.close('dropped');
    await until(() => l.f.endpoint.forwards.list().length === 0, 'the endpoint forgetting the forward', 5000);
    b.direct.dead = false;
    b.link.probe('network');
    await onNewChannel(b, channel);
    expect(await get(localPort, '/three')).toBe('hello from /three');
    expect(b.confirmed).toHaveLength(2);
    expect(await get(localPort, '/four')).toBe('hello from /four');
    expect(b.confirmed).toHaveLength(2);
    expect(await b.forward('close', server.port)).toEqual({ ok: true, value: undefined });
    await expect(get(localPort, '/closed')).rejects.toThrow();
  });

  it('resets a connection to a port nothing listens on, and keeps the forward', async () => {
    const l = await lab();
    const server = await httpServer();
    const port = server.port;
    await closeServer(server);
    const opened = await l.a.forward('open', port);
    if (!opened.ok) throw new Error(`refused: ${opened.error.message}`);
    const { localPort } = opened.value as { localPort: number };
    await expect(get(localPort, '/nothing')).rejects.toThrow();
    expect(await l.a.forward('open', port)).toEqual({ ok: true, value: { localPort } });
  });

  it('ends a terminal and a forward when the `shell` grant is withdrawn mid-stream (`removed`), opening neither again', async () => {
    const l = await lab();
    const server = await httpServer();
    expect(await grantRights(l.f, org.B, ['shell'])).toContain('shell');
    const b = await l.device('macb', { member: 'B' });
    const { ptyId } = (await b.cmd('pty.spawn', SPAWN)) as { ptyId: string };
    l.pty.emit(ptyId, 'x');
    await until(() => screen(b, ptyId) === 'x', 'the terminal’s stream open');
    const opened = await b.forward('open', server.port);
    if (!opened.ok) throw new Error(`refused: ${opened.error.message}`);
    const { localPort } = opened.value as { localPort: number };
    // A connection held open (a request not yet whole), so its stream is open when the grant goes.
    const held = await dial(localPort);
    held.on('error', () => {});
    held.write('GET /held HTTP/1.1\r\nHost: 127.0.0.1\r\n');
    await until(() => server.sockets.length === 1, 'the held connection reaching the machine’s port');
    const reset = new Promise<void>((resolve) => held.once('close', () => resolve()));

    expect(await grantRights(l.f, org.B, [], 2)).toBe(`kept: version 2 for member ${org.B}, no rights`);
    await until(() => b.emitted.some((e) => e.name === 'pty.exit'), 'the terminal ended');
    expect(b.emitted.filter((e) => e.name === 'pty.exit').map((e) => e.payload)).toEqual([{ ptyId, exitCode: null, signal: null }]);
    await reset;
    const asked = l.pty.calls.filter((c) => c.name === 'pty.opQuery').length;
    await sleep(300);
    expect(l.pty.calls.filter((c) => c.name === 'pty.opQuery')).toHaveLength(asked); // the terminal's stream never opened again
    await expect(dial(localPort)).rejects.toThrow(); // the forward's listener closed with it
    expect(await b.route('pty.write', { ptyId, data: 'late' })).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
  });

  it('answers `pty.hostState` for the machine from its link: ready while up, starting while down, said again as it changes', async () => {
    const l = await lab({ link: { UP_GRACE_MS: 100, BACKOFF_MS: [0, 100, 100] } });
    expect(await l.a.cmd('pty.hostState', undefined)).toMatchObject({ state: 'ready', pid: null });
    const states = () => l.a.emitted.filter((e) => e.name === 'pty.hostState').map((e) => e.payload.state);
    l.a.direct.dead = true;
    l.a.carriers.at(-1)!.carrier.close('dropped');
    await until(() => states().at(-1) === 'starting', 'the link down');
    expect(await l.a.cmd('pty.hostState', undefined)).toMatchObject({ state: 'starting' });
    l.a.direct.dead = false;
    l.a.link.probe('network');
    await until(() => states().at(-1) === 'ready', 'the link up again', 5000);
  });
});

const SPAWN = { appSessionId: 'app-1', label: 't1', cwd: '/work', cols: 80, rows: 24 };
type PtyData = { ptyId: string; offset: number; data: Uint8Array };
const ptyChunks = (d: Device, ptyId: string) => d.emitted.filter((e) => e.name === 'pty.data' && e.payload.ptyId === ptyId).map((e) => e.payload as PtyData);
/** The terminal's output as said, each chunk at the offset after the one before (nothing repeated, nothing skipped). */
function screen(d: Device, ptyId: string): string {
  let at = 0;
  let text = '';
  for (const chunk of ptyChunks(d, ptyId)) {
    expect(chunk.offset).toBe(at);
    text += Buffer.from(chunk.data).toString();
    at += chunk.data.byteLength;
  }
  return text;
}
/** What the machine's pty host was written, in order. */
const typed = (l: Lab, ptyId: string) => l.pty.writes.filter((w) => w.ptyId === ptyId).map((w) => w.data).join('');

/** A grant of `rights` on the machine to `member`, signed by its admin (A). */
async function grantRights(f: Fixture, member: string, rights: Grant['rights'], version = 1): Promise<string> {
  const body: Grant = { org: ORG, machine: f.ref, machineKey: await keyId(f.key.pub), member, rights, version, issued: iso(Date.now()) };
  return (await f.endpoint.cli('grant', ['-'], JSON.stringify(await signRecord(SIGNING_DOMAINS.grant, body, org.a1.stepUp.privateKey, org.a1.stepUp.pub)))).out;
}

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await closeServer(server);
});
/** The link up on a channel after `was`: each channel's `h2` list is its own (`peerCapabilities()`), none while there is none. */
async function onNewChannel(d: Device, was: readonly string[] | null): Promise<void> {
  await until(() => {
    const now = d.link.peerCapabilities();
    return now !== null && now !== was && d.link.state() === 'up';
  }, `${d.id}'s link up on a new channel`, 10_000);
}
/** A dev server on the machine's loopback (this Mac's, in the suite). */
async function httpServer(): Promise<{ port: number; sockets: Socket[]; server: Server }> {
  const sockets: Socket[] = [];
  const server = createServer((req, res) => res.end(`hello from ${req.url}`));
  server.on('connection', (socket) => void sockets.push(socket));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, sockets, server };
}
async function closeServer(server: Server | { server: Server }): Promise<void> {
  const s = 'server' in server ? server.server : server;
  if (!s.listening) return;
  s.closeAllConnections();
  await new Promise((resolve) => s.close(resolve));
}
/** One GET on its own connection. */
function get(port: number, path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = httpGet({ host: '127.0.0.1', port, path, agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve(body));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(10_000, () => req.destroy(new Error(`GET ${path} timed out`)));
  });
}
function dial(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = dialTcp(port, '127.0.0.1', () => resolve(socket));
    socket.once('error', reject);
  });
}

// ---- P5 O7 M6: attention and search across machines ---------------------------------------------------------------------

/**
 * The machine's attention service, as its spine answers `attention.list` and emits `attention.changed` (owner `machine`):
 * a request raised on a session's launch is an item, settled when the request is answered. The question sheet's C6.2:
 * and `attention.snapshot`, which the endpoint's feed reads instead where both sides listed `rl2.sheet`, as this app's
 * device now does (src/services/attention/service.ts answers both); nothing here is silent.
 */
function machineAttention(l: Lab) {
  const items = new Map<string, AttentionItem[]>();
  l.f.spine.handle('attention.list', () => [...items.values()].flat());
  l.f.spine.handle('attention.snapshot', () => ({ items: [...items.values()].flat(), silent: [] }));
  const set = (app: string, list: AttentionItem[]) => {
    if (list.length === 0) items.delete(app);
    else items.set(app, list);
    l.f.host.emitMachine('attention.changed', { appSessionId: app, items: list, silent: [] });
  };
  return {
    raise(app: string, kind: 'question' | 'permission', requestId: string): AttentionItem {
      l.host.request(app, kind, requestId);
      const raised = item(app, kind, new Date().toISOString(), { id: `att-${requestId}` as AttentionItem['id'], request: { requestId: requestId as never, toolUseId: `tu-${requestId}` as never, taskId: null, agentId: null } });
      set(app, [...(items.get(app) ?? []), raised]);
      return raised;
    },
    settle(app: string, requestId: string): void {
      set(app, (items.get(app) ?? []).filter((i) => i.request.requestId !== requestId));
    },
  };
}

/** The app's notifier over the device's adapter (this Mac's spine empty): the dock's badge and the notifications raised. */
function notifierOf(d: Device) {
  const badges: number[] = [];
  const raised: Array<{ request: NotifyRequest; closed: boolean }> = [];
  const stop = startNotifier(fakeSpineView(), {
    port: {
      notify: (_client, request) => {
        const shown = { request, closed: false };
        raised.push(shown);
        return { close: () => void (shown.closed = true) } satisfies NotificationHandle;
      },
      badge: (_client, count) => void badges.push(count),
      focus: () => ({ focused: false }) as never,
    },
    isFocused: () => false, // both windows unfocused
    isViewing: () => false,
    navigate: () => {},
    failure: () => {},
    settings: () => SETTINGS_DEFAULTS_V21,
    emit: () => true,
    emitFrom: () => true,
    remote: d.adapter.attention,
    now: () => Date.now() - 60_000,
  });
  cleanups.push(stop);
  return { badge: () => badges.at(-1), raised };
}

const attentionSaid = (d: Device) => d.emitted.filter((e) => e.name === 'remote.attention').map((e) => e.payload as { machine: string; items: AttentionItem[]; greyed: boolean });

describe('attention and search across machines (P5 O7 M6)', { timeout: 30_000 }, () => {
  it('counts and raises a request on a session no tab holds, from the machine’s feed, and clears it everywhere once another device answers', async () => {
    const l = await lab();
    const b = await l.device('mac2');
    const service = machineAttention(l);
    const s = l.host.add('app-1');
    l.place('app-1');
    const seen = notifierOf(l.a);
    l.a.roster();
    await until(() => attentionSaid(l.a).length === 1, 'the feed’s first snapshot');
    // The empty snapshot isn't an all-clear: this fixture hasn't restated its terminal roster yet.
    expect(attentionSaid(l.a)).toEqual([{ machine: l.f.ref, items: [], greyed: false }]);
    await sminos(l.f, []);
    await until(() => attentionSaid(l.a).length === 2, 'the empty roster completes the report');
    expect(attentionSaid(l.a).at(-1)).toEqual({ machine: l.f.ref, items: [], greyed: false, reported: true });

    service.raise('app-1', 'question', 'req-q');
    await until(() => itemsOf(l.a, 'app-1')?.length === 1, 'the request on a device with no tab');
    expect(of(l.a, 'remote.session', 'app-1')).toEqual([]); // nothing streamed: no tab holds it
    expect(seen.badge()).toBe(1);
    expect(seen.raised.map((n) => n.request.title)).toEqual(['mini']);

    await opened(b, 'app-1', s.launchId);
    expect(await b.cmd('session.answer', { appSessionId: 'app-1', presentedEventId: s.requests.get('req-q')!.id, requestId: 'req-q', answer: { kind: 'question', answers: { 'Which way?': 'left' } } })).toEqual({ outcome: 'delivered' });
    service.settle('app-1', 'req-q');
    await until(() => itemsOf(l.a, 'app-1')?.length === 0, 'the item cleared on the device with no tab');
    expect(seen.badge()).toBe(0);
    expect(seen.raised.map((n) => n.closed)).toEqual([true]);
    expect(attentionSaid(l.a)).toHaveLength(2);
  });
});

// P5 O7 M5a (M5a's "Proves" for this file): a remote session's artifacts through the real channel and the real endpoint
// over the harness's artifact store: exported within its command's budget, its session's capabilities read and followed,
// and bytes both ways in the tagged form (never a fake dispatch).
describe('artifacts across machines (P5 O7 M5a)', { timeout: 30_000 }, () => {
  const ID = '9a1f0c4e-6b2d-4c8a-9e1f-2b3c4d5e6f70';
  const STATE = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) % 256);

  it('answers an export that takes longer than the link’s default deadline within its command’s budget', async () => {
    const l = await lab({ link: { CALL_TIMEOUT_MS: 200 }, budgets: COMMAND_BUDGETS_MS });
    l.host.artifact(ID, ['app-1']);
    l.f.spine.handle('artifacts.export', async () => (await sleep(600), { path: `/m/artifacts/${ID}/exports/3-pdf.pdf`, revision: 3 }));
    expect(await l.a.cmd('artifacts.export', { artifactId: ID, format: 'pdf' })).toEqual({ path: `/m/artifacts/${ID}/exports/3-pdf.pdf`, revision: 3 });
    // an unbudgeted read held as long is given up on at the default
    l.f.spine.handle('library.spaces', async () => (await sleep(600), { spaces: [] }));
    expect(await l.a.route('library.spaces', undefined)).toMatchObject({ ok: false, error: { code: 'timeout' } });
  });

  it('reads a remote session’s capabilities and follows their change on its checkout feed', async () => {
    const l = await lab();
    l.host.add('app-1');
    l.place('app-1');
    l.f.spine.handle('session.capabilities', () => ({ browser: { available: false, reason: 'no tab engine on mini' } }));
    expect(await l.a.cmd('session.capabilities', { appSessionId: 'app-1' })).toEqual({ browser: { available: false, reason: 'no tab engine on mini' } });
    await opened(l.a, 'app-1', 'launch-1');
    await until(() => l.host.calls.length > 0 && l.a.link.state() === 'up', 'the checkout feed');
    await sleep(100);
    l.host.emitMachine('session.capabilitiesChanged', { appSessionId: 'app-1', capabilities: { browser: { available: true } } });
    await until(() => of(l.a, 'session.capabilitiesChanged', 'app-1').length > 0, 'the change on the checkout feed');
    expect(of(l.a, 'session.capabilitiesChanged', 'app-1')).toEqual([{ appSessionId: 'app-1', capabilities: { browser: { available: true } } }]);
  });

  it('a lost answer asks about the Space once made and the chat override once changed, without a second write', async () => {
    const l = await lab();
    const appSessionId = 'app-1';
    const { launchId, engineSessionId } = l.host.add(appSessionId);
    l.place(appSessionId);
    Object.assign(l.f.records, { linked: () => true, knows: (id: string) => id === engineSessionId });
    await opened(l.a, appSessionId, launchId);
    const space = { id: '10000000-0000-4000-8000-000000000000', name: 'Atlas', createdAt: 0 };
    l.host.handlers.set('spaces.create', () => ({ space }));
    l.a.carriers.at(-1)!.tap.mute = true;
    const made = l.a.cmd('spaces.create', { name: 'Atlas' });
    await until(() => l.host.artifactRuns.length === 1, 'the Space made');
    l.a.carriers.at(-1)!.carrier.close('dropped');
    expect(await made).toEqual({ space });
    expect(l.host.artifactRuns).toHaveLength(1);
    expect(l.a.confirmed).toHaveLength(1);

    const mod = { id: 'maws.to-human', name: 'To-human', description: 'Send messages', version: 1, enabled: true, source: 'off', perSession: 'inherit' };
    l.f.spine.handle('mods.list', () => [mod]);
    l.f.spine.handle('mods.setSessionOverride', () => { mod.perSession = 'off'; });
    await opened(l.a, appSessionId, launchId);
    expect(await l.a.cmd('mods.list', { appSessionId })).toEqual([mod]);
    l.a.carriers.at(-1)!.tap.mute = true;
    const changed = l.a.cmd('mods.setSessionOverride', { appSessionId, id: mod.id, value: 'off' }, { shown: { launch: launchId, conversation: engineSessionId } });
    await until(() => mod.perSession === 'off', 'the chat changed');
    l.a.carriers.at(-1)!.carrier.close('dropped');
    expect(await changed).toBeUndefined();
    expect(l.f.spine.claimed.filter(c => c.name === 'mods.setSessionOverride')).toHaveLength(1);
    expect(l.a.confirmed).toHaveLength(1);
    endpointWithout('rl2.spaces', 'rl2.chat-mod');
    const older = await l.device('mac3');
    for (const [name, input] of [['spaces.create', { name: 'Atlas' }], ['mods.list', { appSessionId }]] as const)
      expect(await older.route(name, input)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(older.confirmed).toHaveLength(0);
  });

  it('reads only the session’s fold summaries at view, not the rest of the owner channel', async () => {
    const l = await lab();
    l.host.add('app-1');
    l.place('app-1');
    const reader = await l.device('mac2', { member: 'B' });
    const appSessionId = 'app-1';
    const read = () => reader.route('ownerChannel.folds', { appSessionId });
    const runs = [{ first: 'first', last: 'last', summary: 'Inspected 20 files' }];
    const asked: unknown[] = [];
    l.f.spine.handle('ownerChannel.folds', (input) => (asked.push(input), { runs }));
    expect(await read()).toMatchObject({ ok: false, error: { issues: { refusal: 'grade' } } });
    expect(asked).toEqual([]);
    l.f.records.set({ lane: 'B', session: 'eng-app-1', owners: ['@machine'], shares: [{ member: org.B, grade: 'view' }] }, appSessionId);
    expect(await read()).toMatchObject({ ok: true, value: { runs } });
    expect(asked).toEqual([{ appSessionId, conversation: 'eng-app-1' }]);
    expect((await reader.route('ownerChannel.state', { appSessionId })).ok).toBe(false);
    endpointWithout('rl2.folds');
    const old = await l.device('mac3');
    expect(await old.route('ownerChannel.folds', { appSessionId })).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(asked).toHaveLength(1);
  });

  // RW10 G7
  it('reads what became of a remote session’s messages and hears their changes on its checkout feed, and asks a machine that knows nothing of them nothing', async () => {
    const l = await lab();
    l.host.add('app-1');
    l.place('app-1');
    const fates = (step: string) => ({ session: 'eng-app-1', messages: [{ id: 'm:1', project: 'atlas', ref: 'ab12cd34:1', at: '2026-12-30T05:01:12.040Z', to: [{ n: 0, session: 's-2', alias: 'planner', step }] }] });
    let step = 'left';
    const follows: boolean[] = [];
    l.f.spine.handle('session.fates', () => fates(step));
    l.f.spine.handle('session.fates.follow', (input: unknown) => void follows.push((input as { on: boolean }).on));
    expect(await l.a.cmd('session.fates.follow', { appSessionId: 'app-1', on: true })).toBeUndefined();
    expect(follows).toEqual([]); // the page's own following asks nothing there
    expect(await l.a.cmd('session.fates', { appSessionId: 'app-1' })).toEqual(fates('left'));
    await opened(l.a, 'app-1', 'launch-1');
    await until(() => of(l.a, 'session.fatesChanged', 'app-1').length === 1, 'the word as the feed’s following begins');
    expect(follows).toEqual([true]);
    step = 'entered';
    l.host.emitMachine('session.fatesChanged', { appSessionId: 'app-1' });
    await until(() => of(l.a, 'session.fatesChanged', 'app-1').length === 2, 'the change on the checkout feed');
    expect(await l.a.cmd('session.fates', { appSessionId: 'app-1' })).toEqual(fates('entered'));

    endpointWithout('rl2.fates');
    const older = await l.device('mac2');
    const asked = l.host.calls.length;
    expect(await older.route('session.fates', { appSessionId: 'app-1' })).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(l.host.calls.slice(asked).filter((c) => c.name.startsWith('session.fates'))).toEqual([]);
  });

  it('carries bytes both ways tagged: a version’s state read as a Uint8Array, a 64 KiB asset sealed, verified and written as sent', async () => {
    const l = await lab();
    l.host.artifact(ID, ['app-1']);
    l.host.reads.set('artifacts.versionState', () => ({ bytes: STATE }));
    const state = (await l.a.cmd('artifacts.versionState', { artifactId: ID, versionId: 1 })) as { bytes: unknown };
    expect(state.bytes).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(state.bytes as Uint8Array).equals(Buffer.from(STATE))).toBe(true);
    expect(validateCommandOutput('artifacts.versionState', state)).toMatchObject({ ok: true }); // the renderer's schema reads it

    const asset = new Uint8Array(randomBytes(64 * 1024));
    l.host.handlers.set('artifacts.uploadAsset', () => ({ assetId: '0b1c2d3e-4f50-4617-8899-aabbccddeeff', ref: 'assets/logo.png' }));
    expect(await l.a.cmd('artifacts.uploadAsset', { artifactId: ID, name: 'logo.png', mime: 'image/png', bytes: asset })).toEqual({ assetId: '0b1c2d3e-4f50-4617-8899-aabbccddeeff', ref: 'assets/logo.png' });
    const [run] = l.host.artifactRuns.filter((r) => r.name === 'artifacts.uploadAsset');
    expect((run!.input as { bytes: unknown }).bytes).toBeInstanceOf(Uint8Array);
    expect(Buffer.from((run!.input as { bytes: Uint8Array }).bytes).equals(Buffer.from(asset))).toBe(true);
  });
});

// ---- P5 O7 M5b: pages and documents across machines ----------------------------------------------------------------------

// M5b's "Proves" for this file: a remote session's page fetched through the real endpoint, over a scratch store under the
// fake services (the artifact endpoint's own library: its headers, its ranges, the bridge script), and served to a
// `Request` through main's real chain; a document behind the endpoint's document channels (a real Yjs host speaking A's
// frames) edited across a forced drop. The device's document bridge is main's own (src/main/artifacts/remote-open.ts), its
// window's replica the real port provider on the port the bridge posts, reopened as the ArtifactHost reopens it.
const PAGE_ID = '3c4d5e6f-7a8b-4c9d-8eaf-b1c2d3e4f506';
const DOC_ID = '4d5e6f7a-8b9c-4dae-9fb0-c2d3e4f50617';
const PAGE = '<!doctype html><html><head><title>Report</title></head><body><h1>Report from the mini</h1></body></html>';
const pageUrl = (id: string, path = 'index.html') => `maws-artifact://${id}/live/${path}`;
const text = (doc: Doc) => doc.get('root').toString();

/**
 * Main's chain as `startArtifacts` installs it, the device's remote responder in it (as app.ts passes it); `local` is
 * each read of this Mac's engine host, which has no artifact of the machine's.
 */
function mainChain(d: Device): { fetch(request: Request): Promise<Response>; local: string[] } {
  const local: string[] = [];
  const root = mkdtempSync(join(tmpdir(), 'maws-o7-scheme-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const hosts = {
    dispatch: async (_owner: string, name: string, input: { artifactId?: string }) => (local.push(`${name} ${input?.artifactId}`), { ok: false, error: { code: 'invalid_input', message: 'no such artifact' } }),
    postDocPort: () => false,
    closeDocPorts: () => {},
    onState: () => () => {},
    onStreaming: () => () => {},
    onEvent: () => () => {},
    peer: () => null,
  };
  const noop = (() => {}) as never;
  const started = startArtifacts({ hosts: hosts as unknown as ArtifactsDeps['hosts'], register: noop, registerMachine: noop, emit: noop, env: {}, openWindow: noop, root, artifactsSocket: '/tmp/artifacts.sock', remote: d.adapter.artifacts.scheme });
  cleanups.push(() => started.stop());
  const handler = schemes.handlers.at(-1)!;
  return { fetch: (request) => handler(request), local };
}

/**
 * The machine's document host behind the endpoint's document channels (as `mawsd` relays them to the engine host), over
 * the fake host port (`fakeDocuments`, which keeps each channel's open, the frames the endpoint wrote and its end): one
 * Yjs doc per artifact, speaking A's frames to each channel as the engine host's document service does as far as a
 * replica can observe (src/artifacts/document/editor/memory-host.ts's rules): step 1 at the open, a step 2 for a step 1,
 * each content frame applied and acked by the channel's count, what lands sent to the other channels, awareness relayed.
 * Each answer goes a turn later, as over the host's socket. Installed before the endpoint starts.
 */
function documentHost(services: FakeServices) {
  const port = fakeDocuments(services);
  type Held = { doc: Doc; revision: number; channels: Map<number, number> /* the content frames each channel sent */ };
  const held = new Map<string, Held>();
  const artifactOf = new Map<number, string>();
  const send = (channel: number, frame: Frame) => queueMicrotask(() => port.send(channel, encodeFrame(frame)));
  const heldOf = (artifactId: string): Held => {
    const existing = held.get(artifactId);
    if (existing !== undefined) return existing;
    const made: Held = { doc: newDoc(), revision: 0, channels: new Map() };
    cleanups.push(onUpdate(made.doc, (update, origin) => {
      made.revision += 1;
      for (const channel of made.channels.keys()) if (channel !== origin) send(channel, { type: 'update', update, seq: made.revision });
    }));
    held.set(artifactId, made);
    return made;
  };
  const receive = (channel: number, frame: Frame) => {
    const artifact = heldOf(artifactOf.get(channel)!);
    if (!artifact.channels.has(channel)) return; // closed meanwhile
    if (frame.type === 'step1') return send(channel, { type: 'step2', update: diffV1(artifact.doc, frame.sv), revision: artifact.revision });
    if (frame.type === 'awareness') return void [...artifact.channels.keys()].filter((c) => c !== channel).forEach((c) => send(c, frame));
    if (frame.type !== 'step2' && frame.type !== 'update') return;
    applyV1(artifact.doc, frame.update, channel);
    artifact.channels.set(channel, artifact.channels.get(channel)! + 1);
    send(channel, { type: 'ack', frames: artifact.channels.get(channel)!, revision: artifact.revision });
  };
  const { open, close, frame } = services.documents;
  services.documents = {
    ...services.documents,
    open(message) {
      if (!open(message)) return false;
      artifactOf.set(message.channel, message.artifactId);
      const artifact = heldOf(message.artifactId);
      artifact.channels.set(message.channel, 0);
      send(message.channel, { type: 'step1', sv: stateVector(artifact.doc) });
      return true;
    },
    close(channel) {
      close(channel);
      heldOf(artifactOf.get(channel)!).channels.delete(channel);
    },
    frame(channel, bytes) {
      if (!frame(channel, bytes)) return false;
      const decoded = decodeFrame(bytes);
      queueMicrotask(() => receive(channel, decoded));
      return true;
    },
  };
  return {
    port,
    /** The machine's document, as its store holds it. */
    doc: (artifactId: string) => heldOf(artifactId).doc,
    /** A write made on the machine. */
    write: (artifactId: string, value: string) => transact(heldOf(artifactId).doc, () => heldOf(artifactId).doc.get('root').insert(0, value)),
  };
}

/** The machine's endpoint with a document host behind it, a session of its owners' and a document linked to it. */
async function documentLab(options: LabOptions = {}) {
  const services = fakeServices();
  const docs = documentHost(services);
  const l = await lab({ ...options, endpoint: { ...options.endpoint, services } });
  l.host.add('app-1');
  l.place('app-1');
  l.host.artifact(DOC_ID, ['app-1']); // a document
  return { l, docs };
}

// A window's webContents as the bridge reaches it through its ClientRef (src/main/ipc/clients.ts).
let windows = 1;
const fakeWindow = () => Object.assign(new EventEmitter(), { id: windows++, postMessage: vi.fn(), isDestroyed: () => false });

/** A window's replica of a document: the real port provider, on the ports main posts that window. */
function replica() {
  const doc = newDoc();
  const provider = new PortProvider(doc, { log: () => {} });
  cleanups.push(() => provider.destroy());
  const window = fakeWindow();
  return { doc, provider, window, client: clientOf(window as never) };
}
type Replica = ReturnType<typeof replica>;

/**
 * `artifacts.open` from the replica's window, as the ArtifactHost asks it (its first open and every reopen), the port main
 * posts for the answer's channel connected to the replica's provider, and the replica synced with the machine.
 */
async function openOn(d: Device, r: Replica, artifactId = DOC_ID): Promise<{ readOnly: boolean; port: End }> {
  const answer = await d.route('artifacts.open', { artifactId }, { client: r.client });
  if (!answer.ok) throw new Error(`artifacts.open: ${answer.error.code} ${answer.error.message}`);
  const { channel, readOnly } = answer.value as { channel: number; readOnly?: true };
  const posted = r.window.postMessage.mock.calls.find((call) => call[0] === DOC_PORT_CHANNEL && (call[1] as { channel: number }).channel === channel);
  expect(posted?.[1]).toEqual({ channel, artifactId });
  const port = (posted![2] as End[])[0]!;
  r.provider.connect(port);
  await until(() => r.provider.state.phase === 'live' && r.provider.state.synced, `${d.id}'s replica synced`);
  return { readOnly: readOnly === true, port };
}

describe('pages and documents across machines (P5 O7 M5b)', { timeout: 30_000 }, () => {
  it('serves a remote session’s page to a Request through main’s chain, from the machine’s store over the real endpoint as the machine’s scheme answers it, and its asset by range', async () => {
    const l = await lab();
    const store = scratchArtifacts(l.f.services);
    l.host.add('app-1');
    l.place('app-1');
    const row = l.host.artifact(PAGE_ID, ['app-1'], { kind: 'html', title: 'Report' });
    l.host.reads.set('artifacts.list', () => ({ artifacts: [row] }));
    store.put(PAGE_ID, 'index.html', PAGE);
    const clip = new Uint8Array(randomBytes(300 * 1024));
    store.put(PAGE_ID, 'assets/clip.mp4', clip);
    const chain = mainChain(l.a);
    expect(await l.a.cmd('artifacts.list', { filter: { appSessionId: 'app-1' } })).toEqual({ artifacts: [row] }); // the pane's list: the artifact is the mini's

    const page = await chain.fetch(new Request(pageUrl(PAGE_ID)));
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toMatch(/^text\/html/);
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    expect(page.headers.get('content-security-policy')).toBeTruthy(); // the frame's, as the machine's scheme sets it
    expect(await page.text()).toBe(PAGE.replace('<head>', `<head><script data-maws-bridge>${BRIDGE_SCRIPT}</script>`)); // bridged on the machine

    const range = await chain.fetch(new Request(pageUrl(PAGE_ID, 'assets/clip.mp4'), { headers: { range: 'bytes=1000-1999' } }));
    expect(range.status).toBe(206);
    expect(range.headers.get('content-range')).toBe(`bytes 1000-1999/${clip.byteLength}`);
    expect(Buffer.from(await range.arrayBuffer()).equals(Buffer.from(clip.subarray(1000, 2000)))).toBe(true);
    expect(store.fetches()).toBe(2); // both from the machine's store
    expect(chain.local).toEqual([]); // never this Mac's
  });

  it('lands an edit made across a forced drop: one in flight when the carrier goes (its ack lost) and one typed while the link is down, each in the store once after the reopen', async () => {
    const { l, docs } = await documentLab({ link: { UP_GRACE_MS: 100, BACKOFF_MS: [0, 100, 100] } });
    docs.write(DOC_ID, 'base');
    const r = replica();
    const first = await openOn(l.a, r);
    const { carrier, tap } = l.a.carriers.at(-1)!;
    tap.mute = true; // what the machine says from now on is lost, the edit's ack among it
    r.doc.get('root').insert(4, ' typed');
    await until(() => text(docs.doc(DOC_ID)) === 'base typed', 'the edit in the machine’s store');
    await sleep(50);
    expect(r.provider.state.unsaved).toBe(1); // never acked

    l.a.direct.dead = true;
    carrier.close('dropped');
    await until(() => first.port.closed, 'the window’s port closed with its stream');
    expect(r.provider.state).toMatchObject({ phase: 'off', unsaved: 1 });
    await until(() => l.a.link.state() === 'down', 'the link down');
    r.doc.get('root').insert(10, ' offline'); // typed while the machine can't hear it
    expect(await l.a.route('artifacts.open', { artifactId: DOC_ID }, { client: r.client })).toMatchObject({ ok: false, error: { code: 'host_unavailable', message: 'mini doesn’t answer' } });

    l.a.direct.dead = false;
    l.a.link.probe('network');
    await until(() => l.a.link.state() === 'up', 'the link up again', 10_000);
    await openOn(l.a, r); // the ArtifactHost's reopen: a fresh port and stream, the same provider
    await until(() => r.provider.state.unsaved === 0, 'every edit acked', 10_000);
    expect(text(docs.doc(DOC_ID))).toBe('base typed offline'); // each once
    expect(text(r.doc)).toBe('base typed offline');
  });
});

// ---- P5 O7 M5c: O4's surfaces across machines ----------------------------------------------------------------------------

// M5c's "Proves" for this file: O4's surfaces on another machine through the real link and the real endpoint, over the
// machine's connectors as the spine's root composes them (`composeConnectors`) on the endpoint's spine, route E over the
// connector suite's scripted engine host (test/support/fake-connector-host.ts) and, where a case needs it, a fake route D
// beside it. A dashboard's lease refreshes while its window is shown and is held while hidden; a Connect completes through
// the device's own loopback listener, relayed to the machine, sealing the grant there.
const LIVE = CONNECTOR_ART; // the dashboard: an HTML artifact of a session of the machine's owners, its lease's artifact
const ROWS = { server: 'fixture', tool: 'rows' };
const AS = 'https://auth.example.com';
const NOTES: DirectSource = { directory: '/repo', sourceId: '22222222-2222-4222-8222-222222222222', generation: 1, server: 'notes', scope: 'user', transport: 'http', path: '/h/.claude.json', entryPath: ['mcpServers', 'notes'], observedAt: '2026-11-02T00:00:00.000Z', resourceUrl: 'https://notes.example.com/mcp' };

/** The connector service's view of the machine's index: the dashboard's creator and its project, as its own suite holds them. */
const connectorView = () => fakeSpineView({ records: [record('app-own', { projectId: 'proj' as never, directory: '/repo' })], projects: [project('proj', 0, { directory: '/repo' })] });

/**
 * A fake route D (route D's host leg stands in): the owner's source by name, its discovery answered as an OAuth server
 * answers it (refused until MAWS's own sign-in is saved); never a lease's route, nor Send to's.
 */
function fakeRouteD(provider: () => ConnectorOAuthProvider | null): DirectRoute {
  return {
    route: 'direct',
    resolve: async () => null,
    operationEnded: () => {},
    reconcile: () => {},
    hostLost: () => {},
    stop: () => {},
    close: async () => ({ ok: true, cancelled: 0 }),
    resolveSource: async (_artifactId, server) => (server === NOTES.server ? { ok: true, source: NOTES, tool: { fingerprint: CONNECTOR_FP, readOnly: true } } : { ok: false, why: 'unobserved' }),
    discover: async (source) => {
      const identity = oauthIdentityOf(source);
      const connected = identity !== null && (await provider()?.state(identity))?.state === 'connected';
      return connected ? { ok: true, tools: [{ name: 'search', readOnly: true }] } : { ok: false, failure: 'unavailable', reason: 'unauthorized' };
    },
    locate: async (tool) => tool === 'notion-create-pages' ? [NOTES] : [],
    send: async () => {
      throw new Error('no case here sends to a connector');
    },
  };
}

// The OAuth server and the protected resource of NOTES, as the flow's own suites script them (oauth-flow.test.ts)
const jsonAnswer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
function oauthServers(real: typeof fetch) {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin === 'https://notes.example.com' && url.pathname.startsWith('/.well-known/oauth-protected-resource')) return jsonAnswer({ resource: url.origin, authorization_servers: [AS] });
    if (url.origin === AS && url.pathname === '/.well-known/oauth-authorization-server') {
      return jsonAnswer({
        issuer: AS, authorization_endpoint: `${AS}/authorize`, token_endpoint: `${AS}/token`, registration_endpoint: `${AS}/register`,
        response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
    }
    if (url.origin === AS && url.pathname === '/register') {
      const sent = JSON.parse(String(init?.body)) as { redirect_uris: string[] };
      return jsonAnswer({ client_id: 'client-1', redirect_uris: sent.redirect_uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], client_name: 'MAWS' });
    }
    if (url.origin === AS && url.pathname === '/token') return jsonAnswer({ access_token: 'at-1', token_type: 'bearer', expires_in: 3600, refresh_token: 'rt-1' });
    if (url.hostname === '127.0.0.1') return real(input, init);
    return new Response('not found', { status: 404 });
  };
}

type MachineConnectorsOptions = { routeD?: true; front?: ServicesFront };
/**
 * The machine's connectors on the endpoint's spine, as the spine's root composes them: every command the spine ran, with
 * the ref it ran under (`ran`); the bus's events the machine's own (`emitMachine`), as `mawsd`'s front sends the spine's.
 * With `routeD`, the fake route D and MAWS's own OAuth over a scratch key file beside route E (the machine's loopback
 * never bound: its `listen` throws).
 */
function machineConnectors(l: Lab, options: MachineConnectorsOptions = {}) {
  const host = new FakeConnectorHost();
  host.grants.set(JSON.stringify([ROWS.server, ROWS.tool]), 'read');
  host.endAtStart = true; // each operation ends as it starts: a refresh publishes at once
  const ran: Array<{ name: string; input: Record<string, unknown>; client: ClientRef }> = [];
  const bus = {
    register: (name: string, handler: (input: never, context: HandlerContext) => unknown) =>
      l.f.spine.handle(name, async (input, context) => {
        ran.push({ name, input: input as Record<string, unknown>, client: context.client });
        return handler(input as never, context);
      }),
    emit: (name: EventName, payload: unknown) => {
      if (!validateEventPayload(name, payload).ok) return false;
      l.f.host.emitMachine(name, payload);
      return true;
    },
  };
  // the engine host's reads the scripted host has no answer for
  const dispatch = (owner: string, name: CommandName, input: unknown) => {
    if (name === 'artifacts.get') return Promise.resolve({ ok: true as const, value: { artifact: host.artifact } });
    if (name === 'connectors.observe') return Promise.resolve({ ok: true as const, value: { observed: true } });
    return host.dispatch(owner, name, input);
  };
  const port = options.front?.port ?? { openExternal: async () => ({ opened: false as const, reason: 'no client port here' }) };
  const root = mkdtempSync(join(tmpdir(), 'maws-o7-connectors-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'connectors', 'oauth');
  let provider: ConnectorOAuthProvider | null = null;
  const direct = fakeRouteD(() => provider);
  const relayed = createRelayedCallbacks();
  const part = composeConnectors({
    relayed,
    hosts: { dispatch: dispatch as never, onEvent: host.onEvent as never, onState: host.onState as never, onStreaming: host.onStreaming as never, streaming: host.streaming as never },
    bus: bus as never,
    view: connectorView(),
    realpath: (path) => path,
    port,
    log: () => {},
    ...(options.routeD && {
      direct: () => direct,
      oauth: (own) =>
        (provider = productionConnectorOAuth({
          ...own,
          custody: fileKeyCustody(directory, { excludeFromBackup: async () => true }),
          directory,
          listen: async () => {
            throw new Error('a remote asker’s consent bound the machine’s loopback');
          },
        })),
    }),
  });
  const delivery = startDelivery({ bus: bus as never, hosts: { dispatch: dispatch as never }, connectors: part.delivery, relayed, shellEnv: async () => ({}), port, artifactsRoot: root });
  cleanups.push(() => delivery.stop());
  cleanups.push(() => part.stop());
  return {
    host,
    ran,
    /** The machine's sealed grants (MAWS's own OAuth's records). */
    sealed: () => (existsSync(directory) ? readdirSync(directory).filter((name) => name.endsWith('.sealed')) : []),
    /** The window reports the machine took, in order. */
    shown: () => ran.filter((r) => r.name === 'connectors.windowShown').map((r) => r.input.shown),
    named: (name: string) => ran.filter((r) => r.name === name),
  };
}

/** The endpoint with a session of its owners' and the dashboard linked to it, the machine's connectors on its spine. */
async function leaseLab(options: LabOptions & MachineConnectorsOptions = {}) {
  const l = await lab(options);
  l.host.add('app-1');
  l.place('app-1');
  l.host.artifact(LIVE, ['app-1'], { kind: 'html', title: 'Live' });
  const m = machineConnectors(l, options);
  l.a.roster(); // the machine's gate and its artifacts feed, on the roster's link
  await until(() => resets(l.a).length === 1, 'the machine’s first reset', 10_000);
  return { l, m };
}

const resets = (d: Device) => d.own.filter((e) => e.name === 'connectors.reset').map((e) => e.payload);
type Watching = { leaseId: string; watchId: string };
/** A page's watching lease, as the renderer's connectors client makes one: the lease, its declaration, shown, and a watch. */
async function watching(d: Device, client: EndableClientRef): Promise<Watching> {
  const { leaseId } = (await d.cmd('connectors.open', { artifactId: LIVE }, { client })) as { leaseId: string };
  expect(await d.cmd('connectors.declare', { leaseId, tools: [ROWS] }, { client })).toMatchObject({ ok: true });
  expect(await d.cmd('connectors.visibility', { leaseId, visible: true }, { client })).toEqual({ ok: true });
  const watch = (await d.cmd('connectors.watch', { leaseId, request: { ...ROWS, intervalMs: 30_000 } }, { client })) as { ok: true; watchId: string };
  expect(watch).toMatchObject({ ok: true });
  return { leaseId, watchId: watch.watchId };
}
const updatesOf = (d: Device, w: Watching) => d.emitted.filter((e) => e.name === 'connectors.watchUpdate' && e.payload.leaseId === w.leaseId && e.payload.watchId === w.watchId).map((e) => e.payload.update);

/** One GET of the device's consent listener, as the browser makes it after the redirect: its status and body. */
function browse(url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpGet(url, { agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(10_000, () => req.destroy(new Error(`GET ${url} timed out`)));
  });
}

describe('O4’s surfaces across machines (P5 O7 M5c)', { timeout: 30_000 }, () => {
  it('refreshes a dashboard’s watch on the machine while its window is shown, and holds the lease while it is hidden', async () => {
    const { l, m } = await leaseLab();
    const { client, window } = l.a.page('page-dash');
    const lease = await watching(l.a, client);
    await until(() => updatesOf(l.a, lease).length === 1, 'the watch’s first refresh, said from the machine');
    expect(updatesOf(l.a, lease)[0]).toEqual({ ok: true, result: { content: 'rows 107' }, fetchedAt: expect.any(Number), via: { route: 'engine' } }); // its session withheld
    expect(m.shown()).toEqual([true]); // one report for the device, made before the page's first lease command
    expect(m.named('connectors.windowShown')[0]!.client).toBe(m.named('connectors.open')[0]!.client); // under the channel's one ref
    expect(await l.a.cmd('connectors.refresh', lease, { client })).toEqual({ refreshing: true });
    await until(() => updatesOf(l.a, lease).length === 2, 'the page’s refresh');

    window.set(false);
    await until(() => m.shown().at(-1) === false, 'the hidden window reported to the machine');
    const ran = m.host.started().length;
    expect(await l.a.cmd('connectors.refresh', lease, { client })).toEqual({ refreshing: false });
    expect(await l.a.cmd('connectors.call', { leaseId: lease.leaseId, request: ROWS }, { client })).toEqual({ ok: false, state: 'paused', reason: 'hidden' });
    await sleep(200);
    expect(m.host.started()).toHaveLength(ran); // nothing runs on the machine while the window is hidden
    expect(updatesOf(l.a, lease)).toHaveLength(2);

    window.set(true);
    await until(() => m.shown().at(-1) === true, 'the window shown again, reported');
    expect(await l.a.cmd('connectors.refresh', lease, { client })).toEqual({ refreshing: true }); // the same lease and watch
    await until(() => updatesOf(l.a, lease).length === 3, 'a refresh once shown again');
    expect(m.named('connectors.open')).toHaveLength(1);
    expect(m.named('connectors.close')).toEqual([]); // held while hidden, never closed
  });

  function withClientPort() {
    // the machine's services front's client port (mawsd's), its targets the endpoint's channels
    const front = createServicesFront({
      spine: { ensure: async () => ({}) as never },
      hosts: { forward: async () => ({ t: 'res', id: 'x', ok: false, error: { code: 'host_unavailable', message: 'none' } }) as HostResponse, onRaw: () => () => {}, onStreaming: () => () => {}, parked: () => false },
      intercept: () => null,
      daemon: async () => undefined,
      identity: () => ({ ref: 'TestMachineRef00000000' as MachineRef, name: 'mini', project: { key: 'machine:TestMachineRef00000000', name: 'mini', smnsId: null } }),
      isApp: () => false,
      log: () => {},
    });
    cleanups.push(() => front.close());
    const services = fakeServices();
    services.clientPort = { serve: (ref, target) => front.serveRemote(ref, target) };
    return { services, front };
  }

  it('signs in a plugin through this Mac’s browser and cancels a second sign-in on the machine', async () => {
    const { services, front } = withClientPort();
    const l = await lab({ endpoint: { services } });
    l.a.roster();
    const appSessionId = 'app-1';
    const { launchId, engineSessionId } = l.host.add(appSessionId);
    if (engineSessionId === null) throw new Error('expected a running conversation');
    l.place(appSessionId);
    await opened(l.a, appSessionId, launchId);
    const shown = { launch: launchId, conversation: engineSessionId };
    const pins: unknown[] = [];
    const relayed = createRelayedCallbacks();
    const names = ['plugin:demo:docs', 'notes'];
    const callbacks: string[] = [];
    const service = startSignIn({
      bus: { ...l.f.spine.bus, emit: (name, payload) => (l.host.emitMachine(name, payload), true) },
      host: { call: (async (name: string, input: { callbackUrl: string; redirectUri: string; pressed?: unknown }) => {
        if (name !== 'session.mcpStatus') pins.push(input.pressed);
        if (name === 'session.mcpStatus') return { ok: true, value: { mcpServers: names.map((n) => ({ name: n, scope: 'dynamic', transport: 'http', config: { type: 'http', url: 'https://demo.example/mcp' }, status: n === names[0] && callbacks.length ? 'connected' : 'needs-auth' })) } };
        if (name === 'session.mcpAuthenticate') return { ok: true, value: { ok: true, answer: { authUrl: 'https://demo.example/consent?redirect_uri=' + encodeURIComponent(input.redirectUri), requiresUserAction: true, callbackExpected: true, redirectScheme: 'custom', state: 'state' } } };
        if (name === 'session.mcpOAuthCallback') callbacks.push(input.callbackUrl);
        return { ok: true, value: { ok: true } };
      }) as never },
      onSessionStatus: () => () => {}, onHostLost: () => () => {}, onHostStreaming: () => () => {}, hostStreaming: () => true,
      hostPinsSignIn: () => true,
      sessions: async () => [{ appSessionId, process: 'ready', cwd: '/repo', launchId, engineSessionId }],
      port: front.port, listen: async () => { throw new Error('listener on wrong machine'); }, relayed, machine: 'mini',
    });
    cleanups.push(() => service.stop());
    l.f.spine.handle('connectors.callback', (input, { client }) => relayed.answer(client, input as never));
    const begin = (name: string) => l.a.cmd('connectors.signInDynamicServer', { appSessionId, name }, { shown }) as Promise<{ opId: string }>;
    const member = await l.device('mac2', { member: 'B' });
    l.f.records.set({ lane: 'B', session: engineSessionId, owners: ['@machine'], shares: [{ member: org.B, grade: 'view' }] }, appSessionId);
    await opened(member, appSessionId, launchId);
    for (const name of names) {
      expect(await member.route('connectors.signInDynamicServer', { appSessionId, name }, { shown })).toMatchObject({ ok: false, error: { issues: { refusal: 'grade' } } });
      expect(await l.a.route('connectors.signInDynamicServer', { appSessionId, name }, { shown: { ...shown, launch: 'previous' } })).toMatchObject({ ok: false, error: { issues: { refusal: 'context' } } });
    }
    expect(l.a.opened).toEqual([]);
    for (const [index, name] of names.entries()) {
      const confirmations = l.a.confirmed.length;
      const { opId } = await begin(name);
      expect(l.a.confirmed.length).toBe(confirmations + 1);
      await until(() => l.a.opened.length > index, 'the consent URL here');
      const redirect = new URL(new URL(l.a.opened[index]).searchParams.get('redirect_uri')!);
      expect(redirect.hostname).toBe('127.0.0.1');
      if (index === 0) expect((await browse(`${redirect.href}?code=test&state=state`)).status).toBe(200);
      else expect(await l.a.cmd('connectors.signInCancel', { opId })).toEqual({ cancelled: true });
      const end = index === 0 ? 'done' : 'cancelled';
      await until(() => l.a.emitted.some((e) => e.name === 'connectors.signInChanged' && e.payload.opId === opId && e.payload.state === end), end);
      await expect(browse(redirect.href)).rejects.toThrow();
    }
    expect(callbacks).toHaveLength(1);
    expect(callbacks[0]).toContain('code=test');
    expect(pins).toEqual(Array(4).fill({ launchId, engineSessionId })); // authenticate twice, callback and reconnect once
    l.f.services.engineHostOffers = () => false;
    const older = await l.device('mac3');
    expect(older.link.peerCapabilities()).not.toContain('rl2.dynamic-sign-in');
  });

  it('connects Notion for Send to, and accepts no late answer after cancel or a lost channel', async () => {
    vi.stubGlobal('fetch', vi.fn(oauthServers(fetch)));
    cleanups.push(() => vi.unstubAllGlobals());
    const { services, front } = withClientPort();
    const { l, m } = await leaseLab({ endpoint: { services }, routeD: true, front });
    const look = () => l.a.cmd('delivery.status', { artifactId: LIVE, target: 'notion' }) as Promise<{ state: string; source: { key: string } }>;
    for (const end of ['denied', 'cancelled', 'lost', 'connected']) {
      const status = await look();
      expect(status.state).toBe('signIn');
      const runId = crypto.randomUUID();
      const n = l.a.opened.length;
      const answer = l.a.route('delivery.connect', { artifactId: LIVE, target: 'notion', source: status.source.key, runId });
      await until(() => l.a.opened.length > n, 'the Notion consent');
      const consent = new URL(l.a.opened[n]!);
      const back = consent.searchParams.get('redirect_uri')!;
      const page = (query: string) => browse(`${back}?${query}&state=${consent.searchParams.get('state')}`);
      expect(m.named('delivery.connect').at(-1)?.input.callback).toEqual({ port: Number(new URL(back).port) });
      if (end === 'cancelled') expect(await l.a.cmd('delivery.cancel', { runId })).toEqual({ cancelled: true });
      if (end === 'lost') l.a.carriers.at(-1)!.carrier.close('dropped');
      if (end === 'denied') await page('error=access_denied').catch(() => null);
      if (end === 'connected') expect((await page('code=c-1')).status).toBe(200);
      expect(await answer).toMatchObject(end === 'lost' ? { ok: false, error: { code: 'host_unavailable' } } : { ok: true, value: end === 'connected' ? { ok: true } : { ok: false, why: end } });
      await expect(page('code=late')).rejects.toThrow();
      if (end === 'lost') await until(() => l.a.link.peerCapabilities() !== null, 'reconnected');
      expect(m.sealed()).toHaveLength(end === 'connected' ? 1 : 0);
    }
    expect((await look()).state).toBe('ready');
    expect(m.named('delivery.send')).toEqual([]);
    expect(l.a.logs.join(' ')).not.toMatch(/authorize\?|access_denied|code=|state=|at-1|rt-1/);
  });

  it('completes a Connect through the device’s own loopback listener, the consent’s redirect relayed to the machine, sealing the grant there', async () => {
    vi.stubGlobal('fetch', vi.fn(oauthServers(fetch)));
    cleanups.push(() => vi.unstubAllGlobals());
    const { services, front } = withClientPort();
    const { l, m } = await leaseLab({ endpoint: { services }, routeD: true, front });
    const tools = [{ server: 'notes', tool: 'search' }];
    const notesRow = async () => {
      const { servers } = (await l.a.cmd('connectors.servers', { artifactId: LIVE, tools })) as { servers: Array<{ kind: string; server?: string; handle?: string } & Record<string, unknown>> };
      return servers.find((row) => row.kind === 'source' && row.server === 'notes')!;
    };
    const row = await notesRow();
    expect(await l.a.cmd('connectors.connect', { artifactId: LIVE, sourceHandle: row.handle })).toEqual({ accepted: true });
    await until(() => l.a.opened.length === 1, 'the consent opened on this device');
    const consent = new URL(l.a.opened[0]!);
    expect(consent.origin + consent.pathname).toBe(`${AS}/authorize`);
    const redirect = new URL(consent.searchParams.get('redirect_uri')!);
    expect([redirect.hostname, redirect.pathname]).toEqual(['127.0.0.1', '/callback']); // this device's listener
    const connect = m.named('connectors.connect')[0]!;
    expect(connect.input.callback).toEqual({ port: Number(redirect.port) });
    expect(m.sealed()).toEqual([]);

    // the browser lands on this device's loopback: a stray request first (the flow's own 404, the wait goes on), then the redirect
    expect(await browse(`${redirect.origin}/favicon.ico`)).toEqual({ status: 404, body: '' });
    expect(await browse(`${redirect.href}?code=c-1&state=${consent.searchParams.get('state')}`)).toEqual({ status: 200, body: 'MAWS is connected. You can close this window.' });
    expect(m.named('connectors.callback').map((r) => r.client)).toEqual([connect.client, connect.client]); // under the asking channel's ref
    await until(() => m.sealed().length === 1, 'the grant sealed on the machine');
    // the flow's end, heard on the artifacts feed, ends the listener
    await until(() => l.a.emitted.some((e) => e.name === 'connectors.serversChanged' && (e.payload.ended as { sourceHandle?: string } | undefined)?.sourceHandle === row.handle), 'the flow’s end on the feed');
    let closed = false;
    for (let tries = 0; tries < 50 && !closed; tries += 1) {
      closed = await browse(redirect.href).then(() => false, () => true);
      if (!closed) await sleep(50);
    }
    expect(closed).toBe(true);
    expect(await notesRow()).toMatchObject({ connection: { state: 'connected' }, last: { action: 'connect', ok: true, credential: 'maws' } });
  });
});

// The UX wave (U6f, M3; docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, decision 4, §D,
// R4): the marker of an answer the services' ledger did not keep, end to end. Each page the adapter asks of the link's fake
// is run by the real endpoint over the real services' ledger (the harness's spine, `machine.op`'s code over a file); a
// page whose answer is lost on the way is the same operation met again (a reseal), which the ledger answers with the
// marker, read through the endpoint's own conversion; then `outcomeAsResult` and the adapter. Nothing returns the marker
// but the ledger. The call before the act is refused with the files service's own sentence, which the adapter must know.
describe('an outside read the ledger did not keep, through the real ledger and the endpoint’s conversion (U6f)', () => {
  const APP_OUT = 'app-outside-ledger';
  const FAR_FILE = '/srv/elsewhere/harbour-notes.txt';
  async function served(lost: (n: number) => boolean) {
    const f = await startEndpoint(org, started);
    f.spine.set(APP_OUT, `eng-${APP_OUT}`, { appId: APP_OUT });
    f.records.set({ lane: 'B', session: `eng-${APP_OUT}`, owners: [org.A], access: 'private' }, APP_OUT);
    let runs = 0;
    f.spine.handle('files.readOutside', () => {
      const content = `the keeper's answer number ${++runs}`;
      return { encoding: 'utf8', content, bytes: content.length, offset: 0, length: content.length, truncated: false, mime: 'text/plain', hash: null, utf8: null, named: true, outside: { real: FAR_FILE, writable: true } };
    });
    const r: Remote = await openRemote(f, org.a1, org.A);
    const run = async (action: Action) => {
      const from = r.inbox.length;
      expect(await sendAct(r, action)).toBe('ok');
      return doneOf(r, action, from);
    };
    const link = new FakeLink(); // the device's link, whose acts the endpoint above runs
    link.relink(['rl2.executor.machine', 'rl2.outside-files']);
    link.answers.set('files.read', () => ({ ok: false, error: { code: 'internal', message: FILES_REFUSAL } }));
    let n = 0;
    link.onAct = (handle) =>
      void (async () => {
        const action = r.device.action({ machine: f.ref, action: handle.request.action, args: handle.request.args as Record<string, unknown> });
        if (lost(++n)) {
          await run(action); // it ran, and its answer was lost on the way
          handle.settle((await run(r.device.reseal(action))) as ActOutcome); // the same operation, met again
        } else handle.settle((await run(action)) as ActOutcome);
      })();
    const adapter = createRemoteLaneB({
      local: LOCAL,
      layout: { get: () => null, onChange: () => () => {} },
      remote: () => link as unknown as RemoteLink,
      onRemote: () => () => {},
      emit: () => {},
      isAppPage: () => true,
      owns: () => true,
      log: () => {},
    } as Parameters<typeof createRemoteLaneB>[0]);
    cleanups.push(() => adapter.stop());
    const read = () => adapter.dispatch(link as unknown as RemoteLink, 'files.read', { appSessionId: APP_OUT, path: FAR_FILE, named: true }, { client: endableClientRef('page:1.1'), target: link.machine });
    return { f, link, read, runs: () => runs };
  }

  it('asks once more under a new operation after the marker, and answers the second read; the read ran once per operation', async () => {
    const { link, read, runs } = await served((n) => n === 1);
    expect(await read()).toMatchObject({ ok: true, value: { content: "the keeper's answer number 2", outside: { real: FAR_FILE, writable: true } } });
    expect(link.acts.map((handle) => handle.request.action)).toEqual(['files.readOutside', 'files.readOutside']);
    expect(new Set(link.acts.map((handle) => handle.opId)).size).toBe(2);
    expect(runs()).toBe(2);
  });
});

// The UX wave (U6f, M3's fix wave; Decision Log 27, the review's Important 1, the architect's three conditions): a
// session's file of the machine across a channel's end, through the real link and the real endpoint, the transmissions
// read where they arrive (the endpoint's dispatch to the machine's services, `host.calls`). A copy asks the plain read with
// today's keys alone and waits under the link's hold as it always has, so the link may carry it to any peer; a keyed read
// carries `named` (and the tab's `agent` and `open`) and goes only on the channel whose peer's list was read for it, so it
// is never carried; ended under it, it is read afresh on the next channel within the link's hold of a call (fix wave 2).
describe('a session’s file there across a channel’s end (U6f, Decision Log 27)', { timeout: 30_000 }, () => {
  const APP_FILES = 'app-files';
  const INSIDE = `${CHECKOUT}/notes.txt`;
  const TEXT = 'an invented line of a file there\n';
  const answerOf = (input: Record<string, unknown>): FilesReadOutput => {
    const offset = typeof input.offset === 'number' ? input.offset : 0;
    const length = typeof input.length === 'number' ? input.length : 1024 * 1024;
    const content = TEXT.slice(offset, offset + length);
    return { encoding: 'utf8', content, bytes: TEXT.length, offset, length: content.length, truncated: offset + content.length < TEXT.length, mime: 'text/plain', hash: input.hash === true ? sha256(TEXT) : null, utf8: input.hash === true ? true : null };
  };

  async function served(options: LabOptions = {}) {
    const l = await lab({ outside: true, ...options });
    l.place(APP_FILES);
    const machine = l.f.ref as MachineRef;
    const page = l.a.page('page-files');
    let held: Promise<void> | null = null;
    // the machine's files service: a file inside the checkout read, any other refused as outside the folders
    l.f.spine.handle('files.read', async (input) => {
      const asked = input as Record<string, unknown>;
      if (held !== null) await held;
      if (asked.path !== INSIDE) throw new Error(FILES_REFUSAL);
      return answerOf(asked);
    });
    l.f.spine.handle('files.readOutside', (input) => answerOf(input as Record<string, unknown>));
    const scratch = mkdtempSync(join(tmpdir(), 'maws-u6f-copy-'));
    cleanups.push(() => rmSync(scratch, { recursive: true, force: true }));
    let sinks = 0;
    return {
      l,
      /** Each `files.read` that reached the machine, as it arrived. */
      reads: () => l.host.calls.filter((c) => c.owner === 'machine' && c.name === 'files.read').map((c) => c.input as Record<string, unknown>),
      /** Each `files.readOutside` act that reached the machine's ledger. */
      acts: () => l.host.calls.filter((c) => c.name === 'machine.op' && (c.input as { name?: string }).name === 'files.readOutside'),
      /** Every read reaching the machine from now waits there until released; one reaching it after is answered at once. */
      holdNext(): () => void {
        let release!: () => void;
        held = new Promise<void>((resolve) => (release = resolve));
        return () => {
          held = null;
          release();
        };
      },
      /** The page's keyed read, as the viewer asks it of a session there. */
      keyed: (path: string, extra: Record<string, unknown> = {}) => l.a.route('files.read', { appSessionId: APP_FILES, path, offset: 0, length: 4096, named: true, ...extra }, { client: page.client }),
      /** Today's read of the same file, with no key of this landing: what a tab of a build before it asked. */
      todays: (path: string) => l.a.route('files.read', { appSessionId: APP_FILES, path, offset: 0, length: 4096 }, { client: page.client }),
      /** A frame's copy (`copyInto`) for the page, into a descriptor of the suite's. */
      async copy(path: string, extra: { agent?: true; open?: true } = {}) {
        const sink = await openFile(join(scratch, `sink-${++sinks}`), 'w+');
        try {
          const result = await l.a.adapter.artifacts.copyInto(machine, { appSessionId: APP_FILES as AppSessionId, path }, sink, 8 * MiB, { label: 'a frame of the suite', seen: () => {}, client: page.client, ...extra });
          const { size } = await sink.stat();
          const bytes = Buffer.alloc(size);
          await sink.read(bytes, 0, size, 0);
          return { result, written: bytes.toString('utf8') };
        } finally {
          await sink.close();
        }
      },
      /** The carrier cut with its last answers lost on the way; resolves at the next channel's peer list. */
      async drop(): Promise<void> {
        const was = l.a.link.peerCapabilities();
        this.cut();
        await until(() => l.a.link.state() === 'up' && l.a.link.peerCapabilities() !== null && l.a.link.peerCapabilities() !== was, 'the next channel', 10_000);
      },
      /** The carrier cut with its last answers lost on the way. */
      cut(): void {
        const { carrier, tap } = l.a.carriers.at(-1)!;
        tap.mute = true;
        carrier.close('dropped');
      },
    };
  }
  /** Today's keys of a copy's read, and no other: what any build reads. */
  const TODAYS = ['appSessionId', 'hash', 'length', 'offset', 'path'];

  it('a copy of a file inside the folders asked with no channel current waits under the link’s hold, and lands once a channel comes, its read today’s', async () => {
    const o = await served();
    o.l.a.direct.dead = true;
    o.l.a.carriers.at(-1)!.carrier.close('dropped');
    await until(() => o.l.a.link.peerCapabilities() === null, 'no channel current');
    let settled = false;
    const copying = o.copy(INSIDE, { agent: true, open: true }).finally(() => (settled = true));
    await sleep(300);
    expect(settled, 'the copy waits for a channel').toBe(false);
    expect(o.reads()).toEqual([]);
    o.l.a.direct.dead = false;
    o.l.a.link.probe('network');
    expect(await copying).toEqual({ result: { ok: true, value: { written: TEXT.length } }, written: TEXT });
    expect(o.reads().map((input) => Object.keys(input).sort())).toEqual([TODAYS]);
    expect(o.acts()).toEqual([]);
  });

  it('a copy carried across a reconnect to a peer without the capability is sent there with today’s keys, byte for byte as on the first channel (condition 3a)', async () => {
    const o = await served();
    const release = o.holdNext();
    const copying = o.copy(INSIDE, { agent: true, open: true });
    await until(() => o.reads().length === 1, 'the copy’s read at the machine');
    endpointWithout(OUTSIDE_FILES_CAPABILITY);
    await o.drop();
    release(); // the first channel's answer goes nowhere; the carried read is answered on this one
    expect(o.l.a.link.peerCapabilities()).not.toContain(OUTSIDE_FILES_CAPABILITY);
    expect(await copying).toEqual({ result: { ok: true, value: { written: TEXT.length } }, written: TEXT });
    const [first, carried, ...rest] = o.reads();
    expect(rest).toEqual([]);
    expect(JSON.stringify(carried)).toBe(JSON.stringify(first));
    expect(Object.keys(first!).sort()).toEqual(TODAYS);
  });

  // The architect's condition 2: at a brief drop the tab gets what today's carried read gives it, the answer and no error
  // between, and at a lasting loss today's sentence at today's moment, each beside today's read (no key of this landing)
  // made with it.
  it('a keyed read made, the channel drops briefly: answered on the next channel, as today’s read beside it is; one fresh call with named there, never the old one carried', async () => {
    const o = await served();
    const release = o.holdNext();
    const keyed = o.keyed(INSIDE, { agent: true });
    const todays = o.todays(INSIDE);
    await until(() => o.reads().length === 2, 'both reads at the machine');
    const dropped = o.drop();
    release(); // the first channel's answers go nowhere: its carrier is cut and muted
    await dropped;
    const [mine, theirs] = await Promise.all([keyed, todays]);
    expect(mine).toMatchObject({ ok: true, value: { content: TEXT } });
    expect(theirs).toMatchObject({ ok: true, value: { content: TEXT } });
    const keyedArrivals = o.reads().filter((input) => input.named === true);
    expect(keyedArrivals).toHaveLength(2); // the first on the checked channel, the fresh one on the next
    for (const input of keyedArrivals) expect(input).toEqual({ appSessionId: APP_FILES, path: INSIDE, offset: 0, length: 4096, named: true, agent: true });
  });

  it('a keyed read made, the channel lost for longer than the link holds a call: today’s sentence at the hold’s end, as today’s read beside it, and no error before', async () => {
    const HOLD = 800;
    const o = await served({ link: { CALL_TIMEOUT_MS: HOLD }, adapter: { carriedCallMs: HOLD } });
    const release = o.holdNext();
    const made = Date.now();
    const keyed = o.keyed(INSIDE);
    const todays = o.todays(INSIDE);
    await until(() => o.reads().length === 2, 'both reads at the machine');
    o.l.a.direct.dead = true;
    o.cut();
    release();
    let early = false;
    void keyed.then(() => void (early = Date.now() - made < HOLD - 200));
    const sentence = { ok: false, error: { code: 'host_unavailable', message: 'files.read: machine mini is not reachable' } };
    expect(await todays).toEqual(sentence);
    expect(await keyed).toEqual(sentence);
    expect(early, 'the keyed read answered before the hold’s end').toBe(false);
    expect(o.reads()).toHaveLength(2);
  });
});

// `mawsd`'s browser route inside the daemon (P5 O17 M5; docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, M5's Proves,
// Interfaces §B, §D, §E, §F, §I; acceptance 1, 3, 4, 5, 8): with no app, a live session's cua socket is answered cold by
// the broker, its first real primitive starts the render host and prepares the session there, the fence is taken through
// the engine host, and the session is relayed to the render host until its route moves: an app's arrival (the handover,
// destructive and generation-fenced), the engine's exit, the render host's quiet end; and a viewer of its tab. Each
// decision by itself is browser-route.test.ts's, cua-broker.test.ts's, browser-feed.test.ts's and
// session-capabilities.test.ts's.
//
// Over the daemon in this process on a stand-in Mac (`platform: 'darwin'`, the peer addon a double whose engine is
// ENGINE and whose cua serve is CUA), stand-in engine hosts that hold browser work (M7's build) on real sockets
// (test/support/mawsd-scene.ts), and a stand-in render host: a spawned child the seam holds, its machine.sock link a raw
// client whose hello lists render.client and browser.engine, its per-session socket a real Unix socket that greets as
// MAWS's backend does and makes a tab only after the fence (`browserEngine.work`). cua is a raw client of the
// extension protocol on the daemon's socket for the session.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { createServer, connect, type Server, type Socket } from 'node:net';
import { dirname } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { daemonCuaSocketPath } from '@shared/browser/cua-socket';
import { cuaSocketDir, renderCuaSocketDir } from '@shared/daemon/files';
import { BROWSER_ENGINE_CAPABILITY, CONNECTORS_CLIENT_CAPABILITY, MACHINE_SPINE_CAPABILITY, PEER_CAPABILITIES, RENDER_CLIENT_CAPABILITY } from '@shared/host/socket-protocol';
import type { BrowserEngineRequest } from '@shared/ipc/schema/browser-engine';
import type { BrowserFrame, BrowserInventory } from '@shared/browser/screencast';
import type { AppSessionId } from '@shared/graph/ids';
import { PEER_AUTH_VERSION, type PeerAddon } from '../main/browser/cua/peer';
import type { RunningDaemon } from './daemon';
import type { RenderChild } from './render-seam';
import { MawsdScene, sleep, until, type RawApp, type StandIn } from '../../test/support/mawsd-scene';

const S = '0b6f3c1e-7d2a-4c59-9e41-2f8a6b0d5c73';
const TMP = '/tmp'; // the scene's profile is too long for a session's socket: both cua directories fall back here
const ENGINE = 5_000; // the session's engine
const CUA = 5_001; // its cua serve
const NEXT_ENGINE = 5_100; // the engine a resume starts
const NEXT_CUA = 5_101;
const BROWSER_WORK_HOST = [...PEER_CAPABILITIES.engineHost]; // an engine host of M7's build: its welcome lists host.browserWork
const SCREENCAST = { available: true, viewed: 'screencast' };
const LOCAL = { available: true, viewed: 'local' };

let scene: MawsdScene;
const closers: (() => void)[] = [];

beforeEach(() => {
  scene = new MawsdScene('maws-mb-');
  scene.engineSpawn = { capabilities: BROWSER_WORK_HOST };
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(async () => {
  for (const close of closers.splice(0)) close();
  await scene.dispose();
  rmSync(renderCuaSocketDir(scene.root, TMP), { recursive: true, force: true });
  vi.restoreAllMocks();
});

// The peer identity addon's double: the engine and its cua serve, and a resume's
function fakeAddon(): PeerAddon & { peerPid: number } {
  const table = new Map([
    [ENGINE, { ppid: 1, start: 10 }],
    [CUA, { ppid: ENGINE, start: 20 }],
    [NEXT_ENGINE, { ppid: 1, start: 30 }],
    [NEXT_CUA, { ppid: NEXT_ENGINE, start: 40 }],
  ]);
  const addon = { peerPid: CUA, version: PEER_AUTH_VERSION, peer: () => ({ pid: addon.peerPid, uid: process.getuid!() }), process: (pid: number) => table.get(pid) ?? null };
  return addon;
}

// --- the extension protocol: a u32 little-endian length, then JSON-RPC ----------------------------------------------
type Message = { jsonrpc?: string; id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message: string } };
const frame = (message: unknown) => {
  const body = Buffer.from(JSON.stringify(message));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
};
function reader(onMessage: (message: Message) => void) {
  let buffered = Buffer.alloc(0);
  return (chunk: Buffer) => {
    buffered = Buffer.concat([buffered, chunk]);
    while (buffered.length >= 4 && buffered.length >= 4 + buffered.readUInt32LE(0)) {
      const length = buffered.readUInt32LE(0);
      onMessage(JSON.parse(buffered.subarray(4, 4 + length).toString('utf8')) as Message);
      buffered = buffered.subarray(4 + length);
    }
  };
}

// cua's host on the daemon's socket for the session
class Connector {
  readonly heard: Message[] = [];
  closed = false;
  private next = 0;
  constructor(readonly socket: Socket) {
    socket.on('data', reader((message) => void this.heard.push(message)));
    socket.on('error', () => {});
    socket.on('close', () => void (this.closed = true));
  }
  static open(): Connector {
    const connector = new Connector(connect(daemonCuaSocketPath(cuaSocketDir(scene.root, TMP), S)!));
    closers.push(() => connector.socket.destroy());
    return connector;
  }
  async request(method: string, params: Record<string, unknown> = {}, timeout = 5_000): Promise<Message> {
    const id = ++this.next;
    this.socket.write(frame({ jsonrpc: '2.0', id, method, params }));
    await until(() => this.heard.some((message) => message.id === id) || this.closed, timeout, `the answer to ${method}`);
    const answer = this.heard.find((message) => message.id === id);
    if (!answer) throw new Error(`${method}: the connection closed unanswered`);
    return answer;
  }
  hellos(): number {
    return this.heard.filter((message) => message.method === 'hello').length;
  }
}

// --- the render host's stand-in ----------------------------------------------------------------------------------------
class StandInRenderChild implements RenderChild {
  readonly pid = 4_242;
  private readonly listeners: ((code: number | null, signal: string | null) => void)[] = [];
  kill(): void {
    this.exit(null, 'SIGTERM');
  }
  onExit(listener: (code: number | null, signal: string | null) => void): void {
    this.listeners.push(listener);
  }
  lastLine(): string | null {
    return null;
  }
  exit(code: number | null, signal: string | null = null): void {
    for (const listener of this.listeners.splice(0)) listener(code, signal);
  }
}

class RenderHost {
  link!: RawApp;
  readonly requests: BrowserEngineRequest[] = []; // every browserEngine.request, in order
  readonly holdBack = new Set<'prepare' | 'drop'>(); // operations answered only by `release`
  readonly heldBack: BrowserEngineRequest[] = [];
  readonly tabs = new Map<string, number>(); // per session
  readonly works: string[] = []; // its browserEngine.work answers: `S held ok`, `S zero ok`, `S held forbidden_sender`…
  readonly peers: Socket[] = [];
  readonly views: BrowserEngineRequest[] = []; // M6: its open, ack, input and close requests, in order
  holdInput = false; // M6: an input request is left unanswered (an operation pending when the engine fails)
  private readonly servers = new Map<string, Server>();
  private seen = 0;
  private exited = false;
  private readonly timer: NodeJS.Timeout;
  constructor(readonly child: StandInRenderChild) {
    this.timer = setInterval(() => this.tick(), 5);
    closers.push(() => this.close());
  }
  async connect(): Promise<void> {
    this.link = await scene.app('machine', { capabilities: [RENDER_CLIENT_CAPABILITY, BROWSER_ENGINE_CAPABILITY], appPid: this.child.pid }); // its own pid, never the app's
    this.link.ready();
  }
  private tick(): void {
    if (!this.link?.port) return;
    const events = this.link.messages.filter((message) => message.t === 'evt');
    for (const message of events.slice(this.seen)) {
      this.seen += 1;
      if (message.name === 'render.exit') return void this.exit();
      if (message.name !== 'browserEngine.request') continue;
      const request = message.payload as BrowserEngineRequest;
      this.requests.push(request);
      const op = request.operation.op;
      if ((op === 'prepare' || op === 'drop') && this.holdBack.has(op)) this.heldBack.push(request);
      else void this.handle(request);
    }
  }
  ops(): string[] {
    return this.requests.map((request) => request.operation.op);
  }
  async release(op: 'prepare' | 'drop'): Promise<void> {
    this.holdBack.delete(op);
    const now = this.heldBack.filter((request) => request.operation.op === op);
    this.heldBack.splice(0, this.heldBack.length, ...this.heldBack.filter((request) => request.operation.op !== op));
    for (const request of now) await this.handle(request);
  }
  answer(id: string, result: unknown = { ok: true, value: null }) {
    return this.link.request('browserEngine.answer', { id, result });
  }
  async work(appSessionId: string, held: boolean): Promise<boolean> {
    const answer = await this.link.request('browserEngine.work', { appSessionId, held });
    const error = (answer.error as { code?: string } | undefined)?.code;
    this.works.push(`${appSessionId.slice(0, 1)} ${held ? 'held' : 'zero'} ${answer.ok ? 'ok' : error}`);
    return answer.ok === true;
  }
  state(appSessionId: string) {
    const count = this.tabs.get(appSessionId) ?? 0;
    const tabs = Array.from({ length: count }, (_, at) => ({ tabId: `b_00000000000${at}`, title: '', url: 'http://127.0.0.1:4000/', control: 'idle' }));
    return this.link.request('browserEngine.state', { appSessionId, inventory: { tabs, selected: tabs[0]?.tabId ?? null, state: 'ready' } });
  }
  async handle(request: BrowserEngineRequest): Promise<void> {
    const { id, appSessionId, operation } = request;
    if (operation.op === 'prepare') {
      // P5 O17 (the session sockets' names): it listens where mawsd's prepare names, as the render host does
      const path = operation.socketPath!;
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const server = createServer((socket) => this.serve(appSessionId, socket));
      await new Promise<void>((resolve) => server.listen(path, resolve));
      this.servers.set(appSessionId, server);
      await this.answer(id);
      await this.state(appSessionId);
    } else if (operation.op === 'open' || operation.op === 'ack' || operation.op === 'input' || operation.op === 'close') {
      this.views.push(request); // M6: a viewer's subscription, served as its producer would
      if (operation.op !== 'input' || !this.holdInput) await this.answer(id);
    } else if (operation.op === 'drop') {
      this.servers.get(appSessionId)?.close();
      this.servers.delete(appSessionId);
      for (const peer of this.peers) peer.destroy();
      const had = (this.tabs.get(appSessionId) ?? 0) > 0;
      this.tabs.delete(appSessionId);
      if (had) await this.work(appSessionId, false);
      await this.answer(id);
    }
  }
  // One cua connection relayed by mawsd: MAWS's hello, then tabs made behind the fence
  private serve(appSessionId: string, socket: Socket): void {
    this.peers.push(socket);
    socket.on('error', () => {});
    socket.write(frame({ jsonrpc: '2.0', method: 'hello', params: { extensionId: 'maws', extensionInstanceId: `maws:${appSessionId}`, version: '0.0.0-test', protocolVersion: 1, profileName: 'MAWS' } }));
    socket.on(
      'data',
      reader((message) => {
        void (async () => {
          const reply = (body: Record<string, unknown>) => !socket.destroyed && socket.write(frame({ jsonrpc: '2.0', id: message.id, ...body }));
          const count = this.tabs.get(appSessionId) ?? 0;
          if (message.method === 'tabs.create') {
            if (count === 0 && !(await this.work(appSessionId, true))) return reply({ error: { code: 1, message: 'the fence was refused' } });
            this.tabs.set(appSessionId, count + 1);
            await this.state(appSessionId);
            return reply({ result: { id: count + 1 } });
          }
          if (message.method === 'tabs.remove') {
            this.tabs.set(appSessionId, Math.max(0, count - 1));
            await this.state(appSessionId);
            if (count === 1) await this.work(appSessionId, false);
            return reply({ result: {} });
          }
          reply({ result: [] });
        })();
      }),
    );
  }
  // M6: a subscription's frame, as its producer posts it (JPEG bytes as base64)
  frame(subscriptionId: string, seq: number, tabId = 'b_000000000000') {
    return this.link.request('browserEngine.frame', { subscriptionId, frame: { tabId, seq, capturedAt: 1, width: 1280, height: 800, viewport: { width: 1280, height: 800 }, jpegBase64: Buffer.from([0xff, 0xd8, seq]).toString('base64') } });
  }
  exit(): void {
    if (this.exited) return;
    this.exited = true;
    this.close();
    this.link.leave(false);
    this.child.exit(0);
  }
  close(): void {
    clearInterval(this.timer);
    for (const server of this.servers.values()) server.close();
    for (const peer of this.peers) peer.destroy();
  }
}

interface Stand {
  daemon: RunningDaemon;
  addon: PeerAddon & { peerPid: number };
  engine: StandIn;
  hosts: RenderHost[];
  host(): RenderHost;
  status(pid: number | null, process?: string): Promise<void>; // handled by mawsd when it resolves
  capabilities(): Promise<Record<string, unknown>>;
  changes(): { appSessionId: string; capabilities: { browser: unknown } }[];
  snapshots(): string[][];
}

// The daemon on a stand-in Mac with the session's engine live (ENGINE), and an observer that hears the capability events
async function stand(options: { quietMs?: number } = {}): Promise<Stand> {
  const hosts: RenderHost[] = [];
  const addon = fakeAddon();
  const daemon = await scene.start({
    permanentClient: true,
    tmp: TMP,
    platform: 'darwin',
    env: { MAWS_USER_DATA: scene.root, MAWS_RENDER_QUIET_MS: String(options.quietMs ?? 60_000) },
    cua: { loadAddon: () => addon },
    render: {
      runtime: () => ({ available: true }),
      spawn: () => {
        const host = new RenderHost(new StandInRenderChild());
        hosts.push(host);
        setImmediate(() => void host.connect());
        return host.child;
      },
    },
  });
  const observer = await scene.app('machine', { capabilities: [], appPid: 1 });
  observer.ready();
  void daemon.hosts.wake('engine-host');
  await until(() => scene.engines.length > 0 && daemon.hosts.snapshot('engine-host').state === 'ready', 5_000, 'the engine host');
  const engine = scene.lastEngine();
  const status = async (pid: number | null, process = 'ready') => {
    await until(() => engine.emitRaw('session.status', { appSessionId: S, status: { appSessionId: S, process, pid } }), 3_000, 'the link’s ready line');
    await daemon.hosts.forward('engine-host', { name: 'engine.ping', input: undefined } as never); // its answer comes after the status line
  };
  const stood: Stand = {
    daemon,
    addon,
    engine,
    hosts,
    host: () => hosts.at(-1)!,
    status,
    capabilities: async () => ((await observer.request('session.capabilities', { appSessionId: S })).value as Record<string, unknown>),
    changes: () => observer.events('session.capabilitiesChanged') as never,
    snapshots: () => engine.named('host.browserWork').map((input) => (input as { held: string[] }).held),
  };
  await status(ENGINE);
  await until(() => scene.logs.some((line) => line.includes('[cua] the peer identity addon')), 3_000, 'the session’s socket');
  return stood;
}

// cua's first browser: its hello, then a tab through the broker's promotion; the render host prepared it
async function firstTab(): Promise<Connector> {
  const cua = Connector.open();
  await until(() => cua.hellos() === 1, 3_000, 'the broker’s hello');
  const created = await cua.request('tabs.create', { url: 'http://127.0.0.1:4000/' });
  expect(created.result).toEqual({ id: 1 });
  return cua;
}

// The app: attached on engine-host.sock and machine.sock, its own cua directory named
async function attachApp(): Promise<{ leave(): void }> {
  const dir = `/tmp/mbapp-${process.pid}-${Date.now()}`;
  mkdirSync(dir, { mode: 0o700 });
  closers.push(() => rmSync(dir, { recursive: true, force: true }));
  const engine = await scene.app('engine-host', { capabilities: [MACHINE_SPINE_CAPABILITY, CONNECTORS_CLIENT_CAPABILITY] });
  const machine = await scene.app('machine', { capabilities: [MACHINE_SPINE_CAPABILITY, CONNECTORS_CLIENT_CAPABILITY] });
  machine.ready();
  expect(await machine.request('machine.client', { browserSocket: dir })).toMatchObject({ ok: true });
  return {
    leave() {
      machine.leave();
      engine.leave();
    },
  };
}

const renderStatus = async (daemon: RunningDaemon) => (await daemon.status()).render!;
const listening = () => until(() => existsSync(daemonCuaSocketPath(cuaSocketDir(scene.root, TMP), S)!), 3_000, 'the session’s socket listening');

describe('the first browser with no app (acceptance 1)', () => {
  it('reads the screencast before Chromium starts, answers cua cold, starts the render host at its first tab, and ends it after the quiet period while cua reconnects cold', async () => {
    const t = await stand({ quietMs: 300 });
    expect((await t.capabilities()).browser).toEqual(SCREENCAST);
    expect(await renderStatus(t.daemon)).toEqual({ state: 'off', detail: null, pid: null, starts: 0, requests: 0 });
    expect(scene.logs.some((line) => line.includes('the render seam loaded') || line.includes('the cold broker loaded')), 'a capability read loads nothing').toBe(false);

    const cua = Connector.open();
    await until(() => cua.hellos() === 1, 3_000, 'the broker’s hello');
    expect((await cua.request('tabs.query')).result).toEqual([]);
    expect((await renderStatus(t.daemon)).starts, 'the inventory starts nothing').toBe(0);

    expect((await cua.request('tabs.create', { url: 'http://127.0.0.1:4000/' })).result).toEqual({ id: 1 });
    expect(cua.hellos(), 'the render host’s hello suppressed').toBe(1);
    expect(t.host().ops()).toEqual(['prepare']);
    expect(t.host().works).toEqual(['0 held ok']);
    expect(t.snapshots().at(-1), 'the fence: the engine host acknowledged the hold before the tab').toEqual([S]);
    expect(await renderStatus(t.daemon)).toMatchObject({ state: 'ready', starts: 1, browserSessions: 1, browserTabs: 1 });

    await sleep(500); // past the quiet period: a held tab keeps the render host
    expect((await renderStatus(t.daemon)).state).toBe('ready');
    expect((await cua.request('tabs.remove', { tabId: 1 })).result).toEqual({});
    await until(() => JSON.stringify(t.snapshots().at(-1)) === '[]', 3_000, 'the hold cleared');
    await until(() => cua.closed, 3_000, 'the render host’s quiet end, the spliced connection with it');
    expect(await renderStatus(t.daemon)).toMatchObject({ state: 'off', starts: 1 });

    const again = Connector.open(); // cua's 5 s retry reaches the broker: nothing starts Chromium before a real primitive
    await until(() => again.hellos() === 1, 3_000, 'the broker’s hello again');
    expect((await again.request('windows.query')).result).toEqual([]);
    expect((await renderStatus(t.daemon)).starts).toBe(1);
    expect(t.changes(), 'the reading never changed').toEqual([]);
  });
});

describe('the handover (acceptance 3)', () => {
  it('an app’s arrival ends the cold and spliced connections, drops the render host’s service, keeps the hold until the drop answers, and its departure returns the session cold', async () => {
    const t = await stand();
    const cua = await firstTab();
    t.host().holdBack.add('drop');
    const app = await attachApp();
    await until(() => cua.closed, 3_000, 'cua’s connection ended at the handover');
    await until(() => t.host().heldBack.length === 1, 3_000, 'the drop sent');
    await until(() => t.changes().length === 1, 3_000, 'the reading’s change');
    expect(t.changes()[0]!.capabilities.browser).toEqual(LOCAL);
    expect(t.snapshots().at(-1), 'the retiring connection keeps its hold until the drop answers').toEqual([S]);

    // the retiring period: its late state and a late acquire refused; its zero and the drop's answer taken
    expect(await t.host().state(S)).toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
    expect(await t.host().work(S, true)).toBe(false);
    expect(t.host().works.at(-1)).toBe('0 held forbidden_sender');

    app.leave();
    await until(() => t.changes().length === 2, 3_000, 'the reading back');
    expect(t.changes()[1]!.capabilities.browser).toEqual(SCREENCAST);
    const next = Connector.open();
    await until(() => next.hellos() === 1, 3_000, 'the broker again');
    const created = next.request('tabs.create', { url: 'http://127.0.0.1:4000/again' });
    await sleep(200);
    expect(t.host().ops(), 'the new prepare waits for the retiring drop’s answer').toEqual(['prepare', 'drop']);
    await t.host().release('drop');
    expect(t.host().works).toContain('0 zero ok');
    expect((await created).result).toEqual({ id: 1 });
    expect(t.host().ops()).toEqual(['prepare', 'drop', 'prepare']);
    expect(t.hosts, 'the same render host serves the next period').toHaveLength(1);
  });
});

describe('the engine’s exit and the engine host’s restart (acceptance 4, 5)', () => {
  it('drops the headless tabs at the engine’s exit, and the resumed engine’s next tab is prepared again in the running render host', async () => {
    const t = await stand();
    const cua = await firstTab();
    await t.status(null, 'exited');
    await until(() => t.host().ops().length === 2, 3_000, 'the drop at the exit');
    expect(t.host().ops()).toEqual(['prepare', 'drop']);
    await until(() => cua.closed, 3_000, 'cua’s connection ended with its engine');
    await until(() => JSON.stringify(t.snapshots().at(-1)) === '[]', 3_000, 'both holds cleared');
    expect(await renderStatus(t.daemon)).toMatchObject({ browserSessions: 0, browserTabs: 0 });

    await t.status(NEXT_ENGINE); // a resume: another engine, its own cua serve
    t.addon.peerPid = NEXT_CUA;
    await listening();
    const next = Connector.open();
    await until(() => next.hellos() === 1, 3_000, 'the resumed engine’s cua, answered cold');
    expect((await next.request('tabs.create', { url: 'http://127.0.0.1:4000/' })).result).toEqual({ id: 1 });
    expect(t.host().ops()).toEqual(['prepare', 'drop', 'prepare']);
    expect(t.hosts, 'prepared again in the running render host').toHaveLength(1);
  });

  // The peer check's root is the pid with its start: the same pid with another start is another engine (§B's exit, as
  // amended at M5's review): what was checked against the old one ends, as O5 M5 holds it, and its headless period too:
  // a new epoch, the drop and its hold settled, and the new engine's first tab prepared again
  it('a reused pid with another start is the engine’s exit: its connections and headless period end, and the new engine’s cua is prepared again', async () => {
    const t = await stand();
    await t.status(null, 'exited');
    const table = t.addon as unknown as { process(pid: number): { ppid: number; start: number } | null };
    const original = table.process.bind(table);
    table.process = (pid) => (pid === ENGINE ? { ppid: 1, start: 99 } : pid === CUA ? { ppid: ENGINE, start: 100 } : original(pid));
    await t.status(ENGINE); // the same pid, another process
    await listening();
    const cua = await firstTab();
    expect(cua.closed).toBe(false);
    await until(() => JSON.stringify(t.snapshots().at(-1)) === JSON.stringify([S]), 3_000, 'the tab held');
    t.host().holdBack.add('drop');
    table.process = (pid) => (pid === ENGINE ? { ppid: 1, start: 199 } : pid === CUA ? { ppid: ENGINE, start: 200 } : original(pid)); // reused again, with no exit seen
    await t.status(ENGINE);
    await until(() => cua.closed, 3_000, 'the connection checked against the replaced engine ended');
    expect(scene.logs.filter((line) => line.includes(`[browser] ${S}: headless → cold (its engine exited)`)), 'a new epoch').toHaveLength(1);
    await until(() => t.host().heldBack.length === 1, 3_000, 'the drop sent');
    expect(t.host().ops()).toEqual(['prepare', 'drop']);
    expect(t.snapshots().at(-1), 'the retiring connection keeps its hold until the drop answers').toEqual([S]);
    await t.host().release('drop');
    await until(() => JSON.stringify(t.snapshots().at(-1)) === '[]', 3_000, 'the hold settled at the drop’s answer');
    const next = await firstTab(); // the new engine's cua, checked against the new root
    expect(next.closed).toBe(false);
    expect(t.host().ops(), 'prepared again').toEqual(['prepare', 'drop', 'prepare']);
    expect(t.hosts, 'in the running render host').toHaveLength(1);
  });

  it('an engine-host restart (the link lost, the status re-read with no pid first) keeps the held tab, both holds and cua’s connection', async () => {
    const t = await stand();
    const cua = await firstTab();
    await t.engine.supervisor.die();
    void t.daemon.hosts.wake('engine-host');
    await until(() => scene.engines.length === 2 && t.daemon.hosts.snapshot('engine-host').state === 'ready', 5_000, 'the successor');
    const successor = scene.lastEngine();
    await until(() => successor.named('host.browserWork').length > 0, 3_000, 'the successor’s first snapshot');
    // the transport's own status ask on the fresh port (P5 O16, detached-transport.ts probeStatus) aside, mawsd's first command
    expect(successor.calls.filter((call) => call.name !== 'host.supervisorStatus')[0]).toEqual({ name: 'host.browserWork', input: { held: [S] } });
    await until(() => successor.emitRaw('session.status', { appSessionId: S, status: { appSessionId: S, process: 'ready', pid: null } }), 3_000, 'the adoption’s first reading');
    successor.emitRaw('session.status', { appSessionId: S, status: { appSessionId: S, process: 'ready', pid: ENGINE } });
    await sleep(200);
    expect(t.host().ops(), 'no drop').toEqual(['prepare']);
    expect(cua.closed).toBe(false);
    expect((await cua.request('tabs.create', { url: 'http://127.0.0.1:4000/2' })).result).toEqual({ id: 2 });
    expect(await renderStatus(t.daemon)).toMatchObject({ browserSessions: 1, browserTabs: 2 });
  });
});

// M6 (Interfaces §F, §G; acceptance 6; D4): a viewer of the agent's tab through DaemonServices.browser, the engine a
// client of the real machine.sock. The inventory reads the route's cache and loads nothing; the first open loads the feed;
// the subscription's end is disposed exactly once, however many of its ends arrive.
describe('a viewer on DaemonServices.browser (acceptance 6)', () => {
  // A headless session with one tab, and a stand-in viewer subscribed to it, controlling
  async function viewing() {
    const t = await stand();
    await firstTab();
    const browser = t.daemon.services.browser;
    const heard: BrowserInventory[] = [];
    closers.push(browser.watchInventory(S as AppSessionId, (inventory) => void heard.push(inventory)));
    const inventory = browser.inventory(S as AppSessionId);
    expect(inventory).toMatchObject({ state: 'ready', tabs: [{ tabId: 'b_000000000000' }] });
    expect(heard.at(-1), 'the current snapshot at once').toEqual(inventory);
    expect(scene.logs.some((line) => line.includes('the viewers’ feed loaded')), 'the inventory and its watchers load no feed').toBe(false);
    const frames: BrowserFrame[] = [];
    const closed: string[] = [];
    const subscription = await browser.open({ appSessionId: S as AppSessionId, epoch: inventory.epoch, tabId: 'b_000000000000', control: true }, { frame: (frame) => void frames.push(frame), closed: (reason) => void closed.push(reason) });
    expect(scene.logs.some((line) => line.includes('the viewers’ feed loaded')), 'the open loads it').toBe(true);
    const open = t.host().views.find((request) => request.operation.op === 'open')!;
    const subscriptionId = (open.operation as { subscriptionId: string }).subscriptionId;
    expect(open.operation).toEqual({ op: 'open', subscriptionId, tabId: 'b_000000000000', control: true });
    expect(await t.host().frame(subscriptionId, 1)).toMatchObject({ ok: true });
    await until(() => frames.length === 1, 3_000, 'the frame');
    expect(frames[0]).toMatchObject({ epoch: inventory.epoch, tabId: 'b_000000000000', seq: 1, jpeg: new Uint8Array([0xff, 0xd8, 1]) });
    return { t, subscription, subscriptionId, frames, closed, inventory };
  }

  it('ends the subscription once when the engine’s connection ends after a successful open, the route’s period end and the connection’s end both arriving', async () => {
    const { t, subscription, closed, inventory } = await viewing();
    t.host().holdInput = true;
    const input = subscription.input(1, { kind: 'key', type: 'down', key: 'a', code: 'KeyA', repeat: false, modifiers: [] });
    await until(() => t.host().views.some((request) => request.operation.op === 'input'), 3_000, 'the input sent on, unanswered');
    t.host().exit();
    await expect(input).rejects.toMatchObject({ reason: 'engine_changed' });
    await until(() => t.daemon.services.browser.inventory(S as AppSessionId).epoch !== inventory.epoch, 3_000, 'a new epoch');
    await sleep(100);
    expect(closed).toEqual(['engine_changed']);
    subscription.close();
    expect(closed, 'disposed once').toEqual(['engine_changed']);
    await expect(t.daemon.services.browser.open({ appSessionId: S as AppSessionId, epoch: inventory.epoch, tabId: 'b_000000000000', control: false }, { frame: () => {}, closed: () => {} })).rejects.toMatchObject({ reason: 'engine_changed' });
  });
});

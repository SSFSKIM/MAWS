import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { HostCommandError } from '@shared/host/runtime';
import { NAMES } from '@shared/ipc/names';
import { REGISTRY } from '@shared/ipc/registry';
import type { MachineRef } from '@shared/machine/ref';
import type { CommandGuard, HostDispatch, MainContext, RemoteDispatch, RouterOptions } from './router';

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const OTHER = 'OtherMachineRef0000000' as MachineRef;

// Electron is faked: `ipcMain.handle` records one handler per channel, and each fake window is the one whose
// webContents the fake event names as its sender.
const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown, machine?: unknown) => Promise<unknown>>(),
  windows: new Map<object, { webContents: { mainFrame: object } }>(),
}));
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, input: unknown, machine?: unknown) => Promise<unknown>) => {
      if (electron.handlers.has(channel)) throw new Error(`second handler for ${channel}`);
      electron.handlers.set(channel, handler);
    },
  },
  BrowserWindow: { fromWebContents: (webContents: object) => electron.windows.get(webContents) ?? null },
}));

import { atAppOrigin } from './app-origin';
import { mainClient } from './clients';
import { CommandFailure, createRouter } from './router';

const DEV_URL = 'http://localhost:5173/';

// An app window's webContents: an EventEmitter with an id, as the router's ClientRef needs it (./clients.ts).
let pageIds = 0;
function appWindow(url = DEV_URL) {
  const mainFrame = { url, parent: null };
  const webContents = Object.assign(new EventEmitter(), { id: ++pageIds, mainFrame, isDestroyed: () => false });
  electron.windows.set(webContents, { webContents });
  return { sender: webContents, senderFrame: mainFrame };
}

type Production = typeof import('./router');
let router: Pick<Production, 'registerMainHandler' | 'registerMachineHandler' | 'interceptCommand' | 'beforeCommand' | 'guardCommand' | 'dispatchLocal' | 'invokeOwn'>;

// A router of its own over production's registry, under production's names: importing the module again for each case, as
// its one production router would need, costs a good part of a second a time.
function load(options: Partial<Omit<RouterOptions, 'appUrl' | 'local'>> = {}) {
  electron.handlers.clear();
  electron.windows.clear();
  const made = createRouter({ ...options, appUrl: DEV_URL, local: LOCAL, registry: REGISTRY });
  made.install();
  router = {
    registerMainHandler: made.registerMain,
    registerMachineHandler: made.registerMachine,
    interceptCommand: made.intercept,
    beforeCommand: made.before,
    guardCommand: made.guard,
    dispatchLocal: made.dispatchLocal,
    invokeOwn: made.invokeOwn,
  };
}

// P5 O6 M2: the preload sends the machine as the invoke's last argument; none is the local machine.
const invoke = (event: unknown, name: string, input?: unknown, ...machine: [unknown?]) => {
  const handler = electron.handlers.get(`maws:cmd:${name}`);
  if (!handler) throw new Error(`no ipcMain handler for ${name}`);
  return handler(event, input, ...machine);
};

const LIGHT = { settings: { ...SETTINGS_DEFAULTS_V21, theme: 'light' }, resolvedTheme: 'light' } as const;

describe('main ipc router', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    load();
  });

  // P5 O6 M2 (OX2): the machine each invoke names
  describe('the machine an invoke names', () => {
    it('hands the notifier the conversation a page is at on another machine, with that machine (RW10 G3)', async () => {
      const handler = vi.fn<(input: unknown, context: MainContext) => void>();
      router.registerMainHandler('attention.viewing', handler);
      await expect(invoke(appWindow(), 'attention.viewing', { appSessionId: 'app-1' }, OTHER)).resolves.toEqual({ ok: true, value: undefined });
      expect(handler.mock.calls.map(([input, { target }]) => [input, target])).toEqual([[{ appSessionId: 'app-1' }, OTHER]]);
    });

    it('refuses a client command whose ids name another machine before its handler runs, and hands the local one as ctx.target', async () => {
      const handler = vi.fn<(input: unknown, context: MainContext) => { navigate: null }>(() => ({ navigate: null }));
      router.registerMainHandler('attention.pendingNavigate', handler);
      await expect(invoke(appWindow(), 'attention.pendingNavigate', undefined, OTHER)).resolves.toEqual({
        ok: false,
        error: { code: 'host_unavailable', message: 'attention.pendingNavigate: not available for a session on another machine yet' },
      });
      expect(handler).not.toHaveBeenCalled();
      await invoke(appWindow(), 'attention.pendingNavigate', undefined, LOCAL);
      expect(handler.mock.calls.map(([, context]) => context.target)).toEqual([LOCAL]);
    });

    // P5 O6 M3: the connection manager reaches another machine
    it('hands a command for another machine to the connection manager, validated, with the asker and the target, and answers what it answers', async () => {
      const handler = vi.fn(() => ({ sessions: [], revision: 0 }));
      const remote = vi.fn<RemoteDispatch>(async () => ({ ok: true, value: { sessions: [], revision: 7 } }));
      load({ remote });
      router.registerMachineHandler('session.list', handler);
      const event = appWindow();
      await expect(invoke(event, 'session.list', {}, OTHER)).resolves.toEqual({ ok: true, value: { sessions: [], revision: 7 } });
      expect(remote).toHaveBeenCalledWith(OTHER, 'session.list', {}, { client: expect.objectContaining({ id: `page:${event.sender.id}.1` }), target: OTHER });
      expect(handler).not.toHaveBeenCalled();
      await expect(invoke(event, 'session.list', { includeArchived: 'yes' }, OTHER)).resolves.toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      expect(remote).toHaveBeenCalledOnce(); // an invalid input never leaves this machine
      await invoke(event, 'session.list', {}, LOCAL);
      expect(handler).toHaveBeenCalledOnce(); // the local machine's stays local
    });

    // P5 O7 M4 (Interfaces §O): the preload envelope's `{machine, session}` form
    it('reads the machine with the session a command was made from, handing it on as ctx.session; a malformed one is refused', async () => {
      const remote = vi.fn<RemoteDispatch>(async () => ({ ok: true, value: { sessions: [], revision: 7 } }));
      load({ remote });
      const handler = vi.fn<(input: unknown, context: MainContext) => typeof LIGHT>(() => LIGHT);
      router.registerMainHandler('settings.get', handler);
      const event = appWindow();
      await expect(invoke(event, 'session.list', {}, { machine: OTHER, session: 'app-1' })).resolves.toEqual({ ok: true, value: { sessions: [], revision: 7 } });
      await invoke(event, 'session.list', {}, { machine: OTHER });
      expect(remote.mock.calls.map(([machine, , , context]) => [machine, context.session])).toEqual([[OTHER, 'app-1'], [OTHER, undefined]]);
      await invoke(event, 'settings.get', undefined, { machine: LOCAL, session: 'app-2' });
      expect(handler.mock.calls.map(([, context]) => [context.target, context.session])).toEqual([[LOCAL, 'app-2']]);
      for (const target of [{ machine: 'a/b' }, { session: 'app-1' }, { machine: OTHER, session: 7 }, { machine: OTHER, extra: true }]) {
        await expect(invoke(event, 'session.list', {}, target)).resolves.toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      }
      expect(remote).toHaveBeenCalledTimes(2);
    });

    // P5 O7 M3: another machine's pty host state is its link's (remote lane B's), and a link out of its session is main's
    it('hands pty.hostState for another machine to the connection manager, and answers a link opened from one of its sessions here with that machine as ctx.target', async () => {
      const remote = vi.fn<RemoteDispatch>(async () => ({ ok: true, value: { state: 'ready', pid: null, restarts: 0, revision: 1 } }));
      load({ remote });
      await expect(invoke(appWindow(), 'pty.hostState', undefined, OTHER)).resolves.toEqual({ ok: true, value: { state: 'ready', pid: null, restarts: 0, revision: 1 } });
      expect(remote.mock.calls.map(([machine, name]) => [machine, name])).toEqual([[OTHER, 'pty.hostState']]);
      const opened = vi.fn<(input: unknown, context: MainContext) => { opened: boolean }>(() => ({ opened: true }));
      router.registerMainHandler('pty.openLink', opened);
      const external = vi.fn<(input: unknown, context: MainContext) => void>(() => undefined);
      router.registerMainHandler('layout.openExternal', external);
      await expect(invoke(appWindow(), 'pty.openLink', { url: 'https://example.com/' }, OTHER)).resolves.toEqual({ ok: true, value: { opened: true } });
      await expect(invoke(appWindow(), 'layout.openExternal', { url: 'https://example.com/' }, OTHER)).resolves.toEqual({ ok: true, value: undefined });
      expect([...opened.mock.calls, ...external.mock.calls].map(([, context]) => context.target)).toEqual([OTHER, OTHER]);
      expect(remote).toHaveBeenCalledOnce();
    });

    // P5 O7 M3: the in-app browser is this Mac's: the Browser tool's commands that name a remote session are answered here,
    // from an explicit list; any other browser command for another machine is refused, an agent's above all
    it('answers the Browser tool’s session commands for another machine here with that machine as ctx.target, and refuses every browser command off the list', async () => {
      const remote = vi.fn<RemoteDispatch>(async () => ({ ok: true, value: undefined }));
      load({ remote });
      const targets: string[] = [];
      const seen =
        <T,>(value: T) =>
        (_input: unknown, context: MainContext): T => {
          targets.push(context.target);
          return value;
        };
      router.registerMainHandler('browser.tabs.list', seen({ tabs: [], selected: {} }));
      router.registerMainHandler('browser.tabs.select', seen(undefined));
      router.registerMainHandler('browser.tabs.open', seen({ tab: null, reused: false }) as never);
      router.registerMainHandler('browser.agent.activities.list', seen({ activities: [] }));
      router.registerMainHandler('browser.tabs.navigate', seen({ accepted: true }));
      await expect(invoke(appWindow(), 'browser.tabs.list', { appSessionId: 'app-1' }, OTHER)).resolves.toEqual({ ok: true, value: { tabs: [], selected: {} } });
      await expect(invoke(appWindow(), 'browser.tabs.select', { appSessionId: 'app-1', tabId: 'b_0123456789ab' }, OTHER)).resolves.toEqual({ ok: true, value: undefined });
      await invoke(appWindow(), 'browser.tabs.open', { appSessionId: 'app-1', url: 'http://127.0.0.1:49152/', select: true }, OTHER);
      expect(targets).toEqual([OTHER, OTHER, OTHER]);
      // off the list: the agent's surface, and a command of the tool that names a tab alone (never sent for another machine)
      await expect(invoke(appWindow(), 'browser.agent.activities.list', { appSessionId: 'app-1' }, OTHER)).resolves.toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
      await expect(invoke(appWindow(), 'browser.tabs.navigate', { tabId: 'b_0123456789ab', to: 'reload' }, OTHER)).resolves.toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
      expect(targets).toHaveLength(3);
      expect(remote).not.toHaveBeenCalled();
    });
  });

  // P5 O3-E M2 (docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, Interfaces §D): main's own route, past the
  // main-only refusal a page's call and dispatchLocal meet, through the same owner switch
  describe('invokeOwn', () => {
    const output = { encoding: 'utf8', content: 'x', bytes: 1, offset: 0, length: 1, truncated: false, mime: 'text/plain', hash: null, utf8: null } as const;

    it('answers a main-only machine command through the embedded binding, which a window and dispatchLocal are refused', async () => {
      const handler = vi.fn(() => output);
      router.registerMachineHandler('files.readResolved', handler);
      await expect(router.invokeOwn('files.readResolved', { path: '/a/b.txt' }, { client: mainClient, target: LOCAL })).resolves.toEqual({ ok: true, value: output });
      expect(handler).toHaveBeenCalledWith({ path: '/a/b.txt' }, { client: mainClient, target: LOCAL });
      await expect(router.dispatchLocal('files.readResolved', { path: '/a/b.txt' }, { client: mainClient, target: LOCAL })).resolves.toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
      await expect(invoke(appWindow(), 'files.readResolved', { path: '/a/b.txt' })).resolves.toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
      expect(handler).toHaveBeenCalledOnce();
      await expect(router.invokeOwn('files.readResolved', { path: 1 }, { client: mainClient, target: LOCAL })).resolves.toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    });
  });

  // P5 O5 M4 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, "One answerer, both directions"): on the host binding,
  // artifacts.export is answered by the root's own registration while the attached daemon does not render, and forwarded
  // once it does; no other machine command moves
  describe('artifacts.export’s local fallback on an older daemon', () => {
    const ARTIFACT = '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f';
    const exported = { path: '/p/artifacts/x/exports/2.pdf', revision: 2 };
    const listed = { encoding: 'utf8', content: 'x', bytes: 1, offset: 0, length: 1, truncated: false, mime: 'text/plain', hash: null, utf8: null } as const;

    it('answers it in main while the daemon does not render, forwards it once it does, and forwards every other machine command throughout', async () => {
      const dispatchToHost = vi.fn<HostDispatch>(async (_owner, name) => ({ ok: true, value: name === 'artifacts.export' ? { ...exported, revision: 3 } : listed }));
      let renders = false;
      load({ dispatchToHost, machine: { kind: 'host', daemonRenders: () => renders } });
      const local = vi.fn(() => exported);
      router.registerMachineHandler('artifacts.export', local);
      const ctx = { client: mainClient, target: LOCAL };
      await expect(router.invokeOwn('artifacts.export', { artifactId: ARTIFACT, format: 'pdf', dialect: 'notion' }, ctx)).resolves.toEqual({ ok: true, value: exported });
      expect(local).toHaveBeenCalledWith({ artifactId: ARTIFACT, format: 'pdf', dialect: 'notion' }, ctx);
      await expect(router.invokeOwn('files.readResolved', { path: '/a/b.txt' }, ctx)).resolves.toEqual({ ok: true, value: listed });
      expect(dispatchToHost).toHaveBeenCalledOnce();
      expect(dispatchToHost).toHaveBeenCalledWith('machine', 'files.readResolved', { path: '/a/b.txt' }, mainClient);

      renders = true;
      await expect(router.invokeOwn('artifacts.export', { artifactId: ARTIFACT, format: 'pdf' }, ctx)).resolves.toEqual({ ok: true, value: { ...exported, revision: 3 } });
      expect(dispatchToHost).toHaveBeenLastCalledWith('machine', 'artifacts.export', { artifactId: ARTIFACT, format: 'pdf' }, mainClient);
      expect(local).toHaveBeenCalledOnce();
    });
  });

  // P5 O7 M5c (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "O4's surfaces: leases, the window, delivery on
  // the machine"): delivery.send is the machine's on a daemon whose welcome lists machine.delivery, and main's shim (the
  // root's registration) answers it on an older one, O5's machine.render pattern; the export's selection stands apart
  describe('delivery.send’s shim on an older daemon', () => {
    const ARTIFACT = '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f';
    const send = { runId: '3d4e5f6a-7b8c-4d9e-8f0a-1b2c3d4e5f6a', target: 'drive', artifactId: ARTIFACT, format: 'docx', destination: { kind: 'default' } } as const;

    it('answers it in main while the daemon lists no machine.delivery, forwards it once it does, and leaves the export to its own capability', async () => {
      const dispatchToHost = vi.fn<HostDispatch>(async (_owner, name) => ({ ok: true, value: name === 'delivery.send' ? { ok: false, why: 'cancelled' } : { path: '/p/x.pdf', revision: 4 } }));
      let delivers = false;
      load({ dispatchToHost, machine: { kind: 'host', daemonRenders: () => true, daemonDelivers: () => delivers } });
      const shim = vi.fn(() => ({ ok: false, why: 'busy' as const }));
      router.registerMachineHandler('delivery.send', shim);
      const ctx = { client: mainClient, target: LOCAL };
      await expect(router.invokeOwn('delivery.send', send, ctx)).resolves.toEqual({ ok: true, value: { ok: false, why: 'busy' } });
      expect(shim).toHaveBeenCalledWith(send, ctx);
      await expect(router.invokeOwn('artifacts.export', { artifactId: ARTIFACT, format: 'pdf' }, ctx)).resolves.toEqual({ ok: true, value: { path: '/p/x.pdf', revision: 4 } });
      expect(dispatchToHost).toHaveBeenCalledWith('machine', 'artifacts.export', { artifactId: ARTIFACT, format: 'pdf' }, mainClient);

      delivers = true;
      await expect(router.invokeOwn('delivery.send', send, ctx)).resolves.toEqual({ ok: true, value: { ok: false, why: 'cancelled' } });
      expect(dispatchToHost).toHaveBeenLastCalledWith('machine', 'delivery.send', send, mainClient);
      expect(shim).toHaveBeenCalledOnce();
    });
  });

  it('refuses a subframe of the app window, a frame gone before dispatch, a sender that is not a window, and a page at another origin', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    router.registerMainHandler('settings.get', () => LIGHT);
    const top = appWindow();
    const subframe = { sender: top.sender, senderFrame: { url: DEV_URL, parent: top.senderFrame } };
    const gone = { sender: top.sender, senderFrame: null };
    const stray = { sender: {}, senderFrame: { url: DEV_URL, parent: null } };
    for (const event of [subframe, gone, stray, appWindow('https://evil.example/')]) {
      await expect(invoke(event, 'settings.get')).resolves.toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
    }
  });

  // The origin test the sender check and the guard's predicate share (./app-origin.ts), over both kinds of app address
  it('takes the built app’s file: page and the dev origin as the app’s, never another origin or an address that does not parse', () => {
    const BUILT = 'file:///Applications/MAWS.app/Contents/Resources/app.asar/out/renderer/index.html';
    const table: [appUrl: string, frameUrl: string, accepted: boolean][] = [
      [BUILT, `${BUILT}#/settings`, true],
      [BUILT, DEV_URL, false],
      [DEV_URL, 'http://localhost:5173/index.html?session=1', true],
      [DEV_URL, 'http://localhost:5174/', false],
      [DEV_URL, 'not an address', false],
    ];
    for (const [appUrl, frameUrl, accepted] of table) expect(atAppOrigin(frameUrl, appUrl), `${frameUrl} under ${appUrl}`).toBe(accepted);
  });

  it('refuses main-only engine configuration even from the app top frame, before interception or host dispatch', async () => {
    const dispatch = vi.fn(async () => ({ ok: true as const, value: undefined }));
    load({ dispatchToHost: dispatch });
    const intercept = vi.fn();
    router.interceptCommand('engine.configure', intercept);
    await expect(invoke(appWindow(), 'engine.configure', { binaryPath: '/tmp/other-engine' })).resolves.toMatchObject({
      ok: false, error: { code: 'forbidden_sender' },
    });
    await expect(invoke(appWindow(), 'engine.policy.set', { enabled: true, limitKiB: 1024, statefulMcpServers: [] })).resolves.toMatchObject({
      ok: false, error: { code: 'forbidden_sender' },
    });
    expect(intercept).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('answers internal, and logs, when a handler throws', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    router.registerMainHandler('settings.get', () => {
      throw new Error('disk on fire');
    });
    await expect(invoke(appWindow(), 'settings.get')).resolves.toEqual({
      ok: false,
      error: { code: 'internal', message: 'disk on fire' },
    });
    expect(log).toHaveBeenCalledOnce();
  });

  // C4 (M5): session.replay.start fails with the host dispatch's own error (a `timeout` is not an `internal`).
  it('answers the IpcError a handler fails with through CommandFailure, code and all, without logging it as a fault', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    router.registerMainHandler('settings.get', () => {
      throw new CommandFailure({ code: 'timeout', message: 'engine-host did not answer session.replay.launch within 10 s' });
    });
    await expect(invoke(appWindow(), 'settings.get')).resolves.toEqual({
      ok: false,
      error: { code: 'timeout', message: 'engine-host did not answer session.replay.launch within 10 s' },
    });
    expect(log).not.toHaveBeenCalled();
  });

  // P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §F, D24): the seam before the owner switch,
  // on both shapes, for the window report and the delivery cancel
  describe('beforeCommand', () => {
    const ART = '11111111-1111-4111-8111-111111111111';
    const LEASE = '66666666-6666-4666-8666-666666666666';
    const runId = '55555555-5555-4555-8555-555555555555';

    it('waits for the hook before forwarding to the machine host, on the host binding too', async () => {
      const dispatchToHost = vi.fn<HostDispatch>(async () => ({ ok: true, value: { leaseId: LEASE } }));
      load({ dispatchToHost, machine: { kind: 'host' } });
      let release!: () => void;
      router.beforeCommand(['connectors.open'], () => new Promise((resolve) => (release = () => resolve(undefined))));
      const event = appWindow();
      const answering = invoke(event, 'connectors.open', { artifactId: ART });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(dispatchToHost).not.toHaveBeenCalled();
      release();
      await expect(answering).resolves.toEqual({ ok: true, value: { leaseId: LEASE } });
      expect(dispatchToHost).toHaveBeenCalledWith('machine', 'connectors.open', { artifactId: ART }, expect.objectContaining({ id: `page:${event.sender.id}.1` }));
    });

    it('answers what a hook answers, short-circuiting the owner and later hooks, and runs for main’s own calls too', async () => {
      const handler = vi.fn(() => ({ cancelled: false }));
      router.registerMachineHandler('delivery.cancel', handler);
      const later = vi.fn(async () => undefined);
      router.beforeCommand(['delivery.cancel'], async () => ({ ok: true, value: { cancelled: true } }));
      router.beforeCommand(['delivery.cancel'], later);
      await expect(invoke(appWindow(), 'delivery.cancel', { runId })).resolves.toEqual({ ok: true, value: { cancelled: true } });
      await expect(router.invokeOwn('delivery.cancel', { runId }, { client: mainClient, target: LOCAL })).resolves.toEqual({ ok: true, value: { cancelled: true } });
      expect(handler).not.toHaveBeenCalled();
      expect(later).not.toHaveBeenCalled();
    });
  });
  // UX wave U11g (docs/doperpowers/plans/2026-11-14-ux-wave-U11g-custom-connector.md, R2): a custom connector's entry
  // refused for a value too long, and for a control character in a value, is answered with an error that, like every
  // line logged meanwhile, holds no part of the value
  it('refuses connectors.addJson for a value too long or holding a control character without echoing the value', async () => {
    const logged = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const dispatch = vi.fn<HostDispatch>(async () => ({ ok: true, value: { opId: 'op-1' } }));
    load({ dispatchToHost: dispatch });
    const values = [`value-one-${'x'.repeat(8_200)}`, 'value-one\u0007more'];
    for (const value of values) {
      for (const entry of [{ type: 'http', url: 'https://files.example.test/mcp', headers: [{ name: 'X-Files-Key', value }] }, { type: 'stdio', command: 'files-probe', args: [], env: [{ name: 'FILES_PROBE_KEY', value }] }]) {
        const input = { cwd: '/tmp/files-probe', binary: '/opt/claude/bin/claude', name: 'files-probe', scope: 'local', entry, folder: '/tmp/files-probe' };
        const answer = await invoke(appWindow(), 'connectors.addJson', input);
        expect(answer).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
        const said = [JSON.stringify(answer), ...logged.flatMap((spy) => spy.mock.calls.map((call) => JSON.stringify(call, (_key, v: unknown) => (v instanceof Error ? v.message : v))))].join('\n');
        for (const form of [value, JSON.stringify(value).slice(1, -1)]) expect(said.includes(form)).toBe(false);
      }
    }
    expect(dispatch).not.toHaveBeenCalled();
    for (const spy of logged) spy.mockRestore();
  });

  // UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, decision 9 and §C; R2): a guard
  // runs after the input is validated and before anything else, for every way a command enters, and its refusal is the
  // route's answer: before the branch to another machine, the hooks, an interceptor and every owner
  describe('guardCommand', () => {
    const ART = '11111111-1111-4111-8111-111111111111';
    const LEASE = '66666666-6666-4666-8666-666666666666';
    const REFUSED = { code: 'forbidden_sender', message: 'refused by the guard' } as const;

    it('runs for the named commands alone, with the validated input and the context; its refusal is the answer, nothing refused continues', async () => {
      const open = vi.fn(() => ({ leaseId: LEASE }));
      const close = vi.fn(() => ({ closed: true }));
      router.registerMachineHandler('connectors.open', open);
      router.registerMachineHandler('connectors.close', close);
      let refuse = true;
      const guard = vi.fn(() => (refuse ? REFUSED : undefined));
      router.guardCommand(['connectors.open'], guard);
      const event = appWindow();
      await expect(invoke(event, 'connectors.open', { artifactId: ART })).resolves.toEqual({ ok: false, error: REFUSED });
      expect(guard).toHaveBeenCalledWith('connectors.open', { artifactId: ART }, { client: expect.objectContaining({ id: `page:${event.sender.id}.1` }), target: LOCAL });
      expect(open).not.toHaveBeenCalled();
      await expect(invoke(event, 'connectors.open', { artifactId: 'not an id' })).resolves.toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      expect(guard).toHaveBeenCalledOnce(); // an invalid input never reaches it
      await expect(invoke(event, 'connectors.close', { leaseId: LEASE })).resolves.toEqual({ ok: true, value: { closed: true } });
      expect(guard).toHaveBeenCalledOnce(); // not named
      refuse = false;
      await expect(invoke(event, 'connectors.open', { artifactId: ART })).resolves.toEqual({ ok: true, value: { leaseId: LEASE } });
    });

    it('stands before the branch to another machine: the connection manager is not called, nor a client command refused for it', async () => {
      const remote = vi.fn<RemoteDispatch>(async () => ({ ok: true, value: { sessions: [], revision: 7 } }));
      load({ remote });
      const guard = vi.fn((_name: unknown, _input: unknown, context: MainContext) => (context.target === OTHER ? REFUSED : undefined));
      router.guardCommand(['session.list', 'attention.pendingNavigate'], guard);
      await expect(invoke(appWindow(), 'session.list', {}, OTHER)).resolves.toEqual({ ok: false, error: REFUSED });
      await expect(invoke(appWindow(), 'session.list', {}, { machine: OTHER, session: 'app-1' })).resolves.toEqual({ ok: false, error: REFUSED });
      await expect(invoke(appWindow(), 'attention.pendingNavigate', undefined, OTHER)).resolves.toEqual({ ok: false, error: REFUSED });
      expect(remote).not.toHaveBeenCalled();
      expect(guard).toHaveBeenCalledTimes(3);
    });

    it('holds for dispatchLocal and invokeOwn as for a page', async () => {
      const remoteClient = { id: 'remote:1/page:3.1', onGone: () => () => {} } as unknown as MainContext['client'];
      const list = vi.fn(() => ({ sessions: [], revision: 3 }));
      router.registerMachineHandler('session.list', list);
      const guard = vi.fn<CommandGuard>(() => REFUSED);
      router.guardCommand(['session.list'], guard);
      await expect(router.dispatchLocal('session.list', {}, { client: remoteClient, target: LOCAL })).resolves.toEqual({ ok: false, error: REFUSED });
      await expect(router.invokeOwn('session.list', {}, { client: mainClient, target: LOCAL })).resolves.toEqual({ ok: false, error: REFUSED });
      await expect(router.dispatchLocal('session.list', {}, { client: remoteClient, target: OTHER })).resolves.toEqual({ ok: false, error: REFUSED });
      expect(guard.mock.calls.map(([, , context]) => [context.client.id, context.target])).toEqual([
        ['remote:1/page:3.1', LOCAL], ['main', LOCAL], ['remote:1/page:3.1', OTHER],
      ]);
      expect(list).not.toHaveBeenCalled();
    });

    it('answers any throw of a guard as internal, logged, forwarding nothing: a plain error and both typed failures alike', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const open = vi.fn(() => ({ leaseId: LEASE }));
      router.registerMachineHandler('connectors.open', open);
      const throws: unknown[] = [
        new Error('the guard broke'),
        new CommandFailure({ code: 'host_unavailable', message: 'the guard broke' }),
        new HostCommandError({ code: 'timeout', message: 'the guard broke' }),
      ];
      for (const thrown of throws) {
        const dispose = router.guardCommand(['connectors.open'], () => {
          throw thrown;
        });
        await expect(invoke(appWindow(), 'connectors.open', { artifactId: ART }), String(thrown)).resolves.toEqual({ ok: false, error: { code: 'internal', message: 'the guard broke' } });
        dispose();
      }
      expect(open).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(3);
    });
  });
});

// The Peers spec's M1 (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md, Constraints, "the wall"): nothing of
// the machine's listing reaches a window unprojected, and no window names a session to sminos.
describe('the peers wall', () => {
  it('gives no window command a field that names a session other than its appSessionId', () => {
    // besides it, a watch's `on`, and M4's wake's `text` (the words) and receipt's `id` (a message's id sminos gave it,
    // eight hex digits, which no session id is). The wake's `session` alone is a session id: the one the window drew the
    // peer with, which main only compares with its own record's and never sends (src/main/peers/index.ts `wake`; the
    // closing review's sweep#1), so what reaches sminos is still main's.
    const NAMES_NO_SESSION = new Set(['on', 'text', 'id']);
    for (const name of NAMES.peers.commands) {
      const shape = (REGISTRY.commands[name].input as unknown as { shape: Record<string, unknown> }).shape;
      expect(Object.keys(shape).filter((key) => !NAMES_NO_SESSION.has(key)), name).toEqual(name === 'peers.wake' ? ['appSessionId', 'session'] : ['appSessionId']);
    }
    expect(REGISTRY.commands['peers.receipt'].input.safeParse({ appSessionId: 'app-1', id: '6d000000-0000-4000-8000-000000000002' }).success).toBe(false);
  });
});

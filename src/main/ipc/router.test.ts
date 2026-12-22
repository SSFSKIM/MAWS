import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import type { MachineRef } from '@shared/machine/ref';
import type { CommandGuard, HostDispatch, MainContext, RemoteDispatch } from './router';

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const OTHER = 'OtherMachineRef0000000' as MachineRef;

// Electron is faked: `ipcMain.handle` records one handler per channel, and each fake window is the one whose
// webContents the fake event names as its sender.
const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown, machine?: unknown) => Promise<unknown>>(),
  windows: new Map<object, { webContents: { mainFrame: object } }>(),
  opened: [] as string[], // C9: what `shell.openExternal` was asked to open
}));
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, input: unknown, machine?: unknown) => Promise<unknown>) => {
      if (electron.handlers.has(channel)) throw new Error(`second handler for ${channel}`);
      electron.handlers.set(channel, handler);
    },
  },
  BrowserWindow: { fromWebContents: (webContents: object) => electron.windows.get(webContents) ?? null },
  shell: { openExternal: async (url: string) => void electron.opened.push(url) },
}));

const DEV_URL = 'http://localhost:5173/';

// An app window's webContents: an EventEmitter with an id, as the router's ClientRef needs it (./clients.ts).
let pageIds = 0;
function appWindow(url = DEV_URL) {
  const mainFrame = { url, parent: null };
  const webContents = Object.assign(new EventEmitter(), { id: ++pageIds, mainFrame, isDestroyed: () => false });
  electron.windows.set(webContents, { webContents });
  return { sender: webContents, senderFrame: mainFrame };
}

type Router = typeof import('./router');
let router: Router;

async function load(appUrl = DEV_URL, dispatchToHost?: Parameters<Router['installRouter']>[0]['dispatchToHost'], remote?: RemoteDispatch) {
  vi.resetModules();
  electron.handlers.clear();
  electron.windows.clear();
  electron.opened.length = 0;
  router = await import('./router');
  router.installRouter({ appUrl, local: LOCAL, dispatchToHost, remote });
}

// P5 O6 M2: the preload sends the machine as the invoke's last argument; none is the local machine.
const invoke = (event: unknown, name: string, input?: unknown, ...machine: [unknown?]) => {
  const handler = electron.handlers.get(`maws:cmd:${name}`);
  if (!handler) throw new Error(`no ipcMain handler for ${name}`);
  return handler(event, input, ...machine);
};

const LIGHT = { settings: { ...SETTINGS_DEFAULTS_V21, theme: 'light' }, resolvedTheme: 'light' } as const;

describe('main ipc router', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await load();
  });

  it('registers one ipcMain handler per command in the registry and nothing else', async () => {
    const { commands } = await import('@shared/ipc/schema');
    expect([...electron.handlers.keys()].sort()).toEqual(Object.keys(commands).map((n) => `maws:cmd:${n}`).sort());
  });

  it('dispatches a valid command from the app window to its main handler', async () => {
    const handler = vi.fn(() => LIGHT);
    router.registerMainHandler('settings.get', handler);
    const event = appWindow();
    await expect(invoke(event, 'settings.get')).resolves.toEqual({ ok: true, value: LIGHT });
    expect(handler).toHaveBeenCalledWith(undefined, { client: expect.objectContaining({ id: `page:${event.sender.id}.1` }), target: LOCAL }); // who asked, for per-client state
  });

  // P5 O6 M2 (OX2): the machine each invoke names
  describe('the machine an invoke names', () => {
    it('treats an invoke that names none, or names the local machine, as the local machine’s', async () => {
      const handler = vi.fn<(input: unknown, context: MainContext) => typeof LIGHT>(() => LIGHT);
      router.registerMainHandler('settings.get', handler);
      const event = appWindow();
      await expect(invoke(event, 'settings.get', undefined)).resolves.toEqual({ ok: true, value: LIGHT });
      await expect(invoke(event, 'settings.get', undefined, LOCAL)).resolves.toEqual({ ok: true, value: LIGHT });
      expect(handler.mock.calls.map(([, context]) => context.target)).toEqual([LOCAL, LOCAL]);
    });

    it('refuses a machine that is not a MachineRef with invalid_input, before the handler', async () => {
      const handler = vi.fn(() => LIGHT);
      router.registerMainHandler('settings.get', handler);
      for (const machine of ['', 'a/b', 42, null]) {
        await expect(invoke(appWindow(), 'settings.get', undefined, machine)).resolves.toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      }
      expect(handler).not.toHaveBeenCalled();
    });

    it('answers a command for another machine host_unavailable until the connection manager reaches it, running no handler', async () => {
      const handler = vi.fn(() => LIGHT);
      router.registerMainHandler('settings.get', handler);
      await expect(invoke(appWindow(), 'settings.get', undefined, OTHER)).resolves.toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
      expect(handler).not.toHaveBeenCalled();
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
      await load(DEV_URL, undefined, remote);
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
      await load(DEV_URL, undefined, remote);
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

    it('answers internal when the connection manager rejects, and still refuses a client command for another machine itself', async () => {
      const remote = vi.fn<RemoteDispatch>(async () => {
        throw new Error('the manager broke');
      });
      await load(DEV_URL, undefined, remote);
      vi.spyOn(console, 'error').mockImplementation(() => {});
      await expect(invoke(appWindow(), 'session.list', {}, OTHER)).resolves.toMatchObject({ ok: false, error: { code: 'internal', message: 'the manager broke' } });
      await expect(invoke(appWindow(), 'attention.pendingNavigate', undefined, OTHER)).resolves.toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
      expect(remote).toHaveBeenCalledOnce();
    });

    it('answers attention.viewing for another machine with no effect', async () => {
      const handler = vi.fn(() => undefined);
      router.registerMainHandler('attention.viewing', handler);
      await expect(invoke(appWindow(), 'attention.viewing', { appSessionId: 'app-1' }, OTHER)).resolves.toEqual({ ok: true, value: undefined });
      expect(handler).not.toHaveBeenCalled();
    });

    // P5 O7 M3: another machine's pty host state is its link's (remote lane B's), and a link out of its session is main's
    it('hands pty.hostState for another machine to the connection manager, and answers a link opened from one of its sessions here with that machine as ctx.target', async () => {
      const remote = vi.fn<RemoteDispatch>(async () => ({ ok: true, value: { state: 'ready', pid: null, restarts: 0, revision: 1 } }));
      await load(DEV_URL, undefined, remote);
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
      await load(DEV_URL, undefined, remote);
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

    // P5 O17 M9b (Interfaces §K, "The app's bridge"): the remote view's commands are this app's for any machine, the
    // session's machine as ctx.target, never sent over the link
    it('answers browser.remote.* for another machine here with that machine as ctx.target', async () => {
      const remote = vi.fn<RemoteDispatch>(async () => ({ ok: true, value: undefined }));
      await load(DEV_URL, undefined, remote);
      const targets: string[] = [];
      router.registerMainHandler('browser.remote.open', (_input, context) => (targets.push(context.target), { viewId: 'v1', inventory: { epoch: 'e', tabs: [], selected: null, state: 'unavailable', reason: 'r' }, view: { kind: 'unavailable' } }));
      router.registerMainHandler('browser.remote.close', (_input, context) => void targets.push(context.target));
      await expect(invoke(appWindow(), 'browser.remote.open', { appSessionId: 'app-1' }, OTHER)).resolves.toMatchObject({ ok: true, value: { viewId: 'v1' } });
      await expect(invoke(appWindow(), 'browser.remote.close', { viewId: 'v1' }, OTHER)).resolves.toEqual({ ok: true, value: undefined });
      expect(targets).toEqual([OTHER, OTHER]);
      expect(remote).not.toHaveBeenCalled();
    });
  });

    // P5 O7 M5a ("Open a copy, and Save As of a remote artifact"): Save As of another machine's artifact saves here, and a
    // copy of another machine's file opens here, each by main's handler with that machine as ctx.target. P5 O7 M5b: and a
    // dashboard's Download of another machine's asset.
    it('answers library.saveAs, remote.openCopy and (M5b) artifacts.downloadAsset for another machine here with that machine as ctx.target', async () => {
      const remote = vi.fn<RemoteDispatch>(async () => ({ ok: true, value: undefined }));
      await load(DEV_URL, undefined, remote);
      const targets: string[] = [];
      router.registerMainHandler('library.saveAs', (_input, context) => (targets.push(context.target), { saved: false }));
      router.registerMainHandler('remote.openCopy', (_input, context) => (targets.push(context.target), { opened: true, message: null }));
      router.registerMainHandler('artifacts.downloadAsset', (_input, context) => (targets.push(context.target), { path: null }));
      await expect(invoke(appWindow(), 'library.saveAs', { artifactId: '11111111-1111-4111-8111-111111111111', source: { export: { revision: 3, format: 'pdf' } } }, OTHER)).resolves.toEqual({ ok: true, value: { saved: false } });
      await expect(invoke(appWindow(), 'remote.openCopy', { machine: OTHER, source: { appSessionId: 'app-1', path: '/w/a.pdf' } }, OTHER)).resolves.toEqual({ ok: true, value: { opened: true, message: null } });
      await expect(invoke(appWindow(), 'artifacts.downloadAsset', { artifactId: '11111111-1111-4111-8111-111111111111', ref: 'assets/data.csv' }, OTHER)).resolves.toEqual({ ok: true, value: { path: null } });
      expect(targets).toEqual([OTHER, OTHER, OTHER]);
      expect(remote).not.toHaveBeenCalled();
    });

    // P5 O7 M5c round 3: a dashboard's snapshot hold of another machine's artifact (the renderer's client sends every
    // artifact-keyed invoke to the artifact's machine) is main's, which holds it on that machine over its link.
    it('answers artifacts.holdDatasets for another machine here with that machine as ctx.target', async () => {
      const remote = vi.fn<RemoteDispatch>(async () => ({ ok: true, value: undefined }));
      await load(DEV_URL, undefined, remote);
      const targets: string[] = [];
      router.registerMainHandler('artifacts.holdDatasets', (_input, context) => (targets.push(context.target), { holdId: '22222222-2222-4222-8222-222222222222' }));
      await expect(invoke(appWindow(), 'artifacts.holdDatasets', { artifactId: '11111111-1111-4111-8111-111111111111', refs: ['assets/query-1.json'] }, OTHER)).resolves.toEqual({ ok: true, value: { holdId: '22222222-2222-4222-8222-222222222222' } });
      expect(targets).toEqual([OTHER]);
      expect(remote).not.toHaveBeenCalled();
    });

  // P5 O6 M3: the local link's entry (src/main/machines/local-link.ts): the route minus the sender check
  // UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, R8 c): a file frame of another
  // machine's session is main's to issue, by copying the file here over that machine's link
  describe('the file frames’ commands', () => {
    const TOKEN = '3f9c2b7e4d1a8c6f0e5b9a2d7c4f1e8b';

    it('layout.frameFile for a session of another machine is answered here with that machine as its target', async () => {
      const remote = vi.fn<RemoteDispatch>(async () => ({ ok: true, value: undefined }));
      await load(DEV_URL, undefined, remote);
      const targets: string[] = [];
      router.registerMainHandler('layout.frameFile', (_input, context) => (targets.push(context.target), { status: 'row', why: 'too-large' }));
      const input = { appSessionId: 'app-1', path: '/w/invented/ledger.pdf' };
      await expect(invoke(appWindow(), 'layout.frameFile', input, OTHER)).resolves.toEqual({ ok: true, value: { status: 'row', why: 'too-large' } });
      await expect(invoke(appWindow(), 'layout.frameFile', input, { machine: OTHER, session: 'app-1' })).resolves.toEqual({ ok: true, value: { status: 'row', why: 'too-large' } });
      await expect(invoke(appWindow(), 'layout.frameFile', input)).resolves.toEqual({ ok: true, value: { status: 'row', why: 'too-large' } });
      expect(targets).toEqual([OTHER, OTHER, LOCAL]);
      expect(remote).not.toHaveBeenCalled();
    });

    it('a frame’s sender is refused both commands', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const frameFile = vi.fn(() => ({ status: 'row' as const, why: 'unserved' as const }));
      const releaseFrame = vi.fn();
      router.registerMainHandler('layout.frameFile', frameFile);
      router.registerMainHandler('layout.releaseFrame', releaseFrame);
      const top = appWindow();
      const subframe = { sender: top.sender, senderFrame: { url: DEV_URL, parent: top.senderFrame } };
      const elsewhere = appWindow('maws-artifact://3f9c2b7e4d1a8c6f0e5b9a2d7c4f1e8b/ledger.pdf');
      for (const event of [subframe, elsewhere]) {
        await expect(invoke(event, 'layout.frameFile', { appSessionId: 'app-1', path: '/w/invented/ledger.pdf' })).resolves.toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
        await expect(invoke(event, 'layout.releaseFrame', { token: TOKEN })).resolves.toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
      }
      expect(frameFile).not.toHaveBeenCalled();
      expect(releaseFrame).not.toHaveBeenCalled();
      await expect(invoke(top, 'layout.releaseFrame', { token: TOKEN })).resolves.toEqual({ ok: true, value: undefined }); // the top frame's is the handler's
    });
  });

  describe('dispatchLocal', () => {
    const remoteClient = { id: 'remote:1/page:3.1', onGone: () => () => {} } as unknown as MainContext['client'];

    it('validates and dispatches with no sender, handing the given client and target to the handler', async () => {
      const handler = vi.fn<(input: unknown, context: unknown) => { sessions: never[]; revision: number }>(() => ({ sessions: [], revision: 3 })); // a machine handler, handed the main context all the same
      router.registerMachineHandler('session.list', handler);
      await expect(router.dispatchLocal('session.list', {}, { client: remoteClient, target: LOCAL })).resolves.toEqual({ ok: true, value: { sessions: [], revision: 3 } });
      expect(handler).toHaveBeenCalledWith({}, { client: remoteClient, target: LOCAL });
      await expect(router.dispatchLocal('session.list', { includeArchived: 1 }, { client: remoteClient, target: LOCAL })).resolves.toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      expect(handler).toHaveBeenCalledOnce();
    });

    it('answers a handler’s CommandFailure with its IpcError, and refuses a main-only command', async () => {
      router.registerMachineHandler('session.list', () => {
        throw new router.CommandFailure({ code: 'timeout', message: 'too slow' });
      });
      await expect(router.dispatchLocal('session.list', {}, { client: remoteClient, target: LOCAL })).resolves.toEqual({ ok: false, error: { code: 'timeout', message: 'too slow' } });
      await expect(router.dispatchLocal('host.configure' as never, {}, { client: remoteClient, target: LOCAL })).resolves.toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
    });

    it('answers internal before the router is installed', async () => {
      vi.resetModules();
      const fresh = await import('./router');
      await expect(fresh.dispatchLocal('session.list', {}, { client: remoteClient, target: LOCAL })).resolves.toMatchObject({ ok: false, error: { code: 'internal' } });
    });
  });

  // P5 O3-E M2 (docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, Interfaces §D): main's own route, past the
  // main-only refusal a page's call and dispatchLocal meet, through the same owner switch
  describe('invokeOwn', () => {
    const output = { encoding: 'utf8', content: 'x', bytes: 1, offset: 0, length: 1, truncated: false, mime: 'text/plain', hash: null, utf8: null } as const;

    it('answers a main-only machine command through the embedded binding, which a window and dispatchLocal are refused', async () => {
      const { mainClient } = await import('./clients');
      const handler = vi.fn(() => output);
      router.registerMachineHandler('files.readResolved', handler);
      await expect(router.invokeOwn('files.readResolved', { path: '/a/b.txt' }, { client: mainClient, target: LOCAL })).resolves.toEqual({ ok: true, value: output });
      expect(handler).toHaveBeenCalledWith({ path: '/a/b.txt' }, { client: mainClient, target: LOCAL });
      await expect(router.dispatchLocal('files.readResolved', { path: '/a/b.txt' }, { client: mainClient, target: LOCAL })).resolves.toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
      await expect(invoke(appWindow(), 'files.readResolved', { path: '/a/b.txt' })).resolves.toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
      expect(handler).toHaveBeenCalledOnce();
      await expect(router.invokeOwn('files.readResolved', { path: 1 }, { client: mainClient, target: LOCAL })).resolves.toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    });

    it('forwards it to the machine host with main’s own client on the host binding', async () => {
      const dispatchToHost = vi.fn<HostDispatch>(async () => ({ ok: true, value: output }));
      vi.resetModules();
      electron.handlers.clear();
      router = await import('./router');
      router.installRouter({ appUrl: DEV_URL, local: LOCAL, dispatchToHost, machine: { kind: 'host' } });
      const { mainClient } = await import('./clients');
      await expect(router.invokeOwn('files.readResolved', { path: '/a/b.txt' }, { client: mainClient, target: LOCAL })).resolves.toEqual({ ok: true, value: output });
      expect(dispatchToHost).toHaveBeenCalledWith('machine', 'files.readResolved', { path: '/a/b.txt' }, mainClient);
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
      vi.resetModules();
      electron.handlers.clear();
      router = await import('./router');
      router.installRouter({ appUrl: DEV_URL, local: LOCAL, dispatchToHost, machine: { kind: 'host', daemonRenders: () => renders } });
      const local = vi.fn(() => exported);
      router.registerMachineHandler('artifacts.export', local);
      const { mainClient } = await import('./clients');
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
      vi.resetModules();
      electron.handlers.clear();
      router = await import('./router');
      router.installRouter({ appUrl: DEV_URL, local: LOCAL, dispatchToHost, machine: { kind: 'host', daemonRenders: () => true, daemonDelivers: () => delivers } });
      const shim = vi.fn(() => ({ ok: false, why: 'busy' as const }));
      router.registerMachineHandler('delivery.send', shim);
      const { mainClient } = await import('./clients');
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

  it('hands a handler the asking page instance’s ClientRef: the same one per page, a new one after a reload', async () => {
    const { pageOf } = await import('./clients');
    const handler = vi.fn<(input: unknown, context: MainContext) => typeof LIGHT>(() => LIGHT);
    router.registerMainHandler('settings.get', handler);
    const event = appWindow();
    await invoke(event, 'settings.get');
    await invoke(event, 'settings.get');
    const [first, second] = handler.mock.calls.map(([, context]) => context.client);
    expect(second).toBe(first);
    expect(pageOf(first!)).toBe(event.sender);
    const gone = vi.fn();
    first!.onGone(gone);
    event.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(gone).toHaveBeenCalledOnce();
    await invoke(event, 'settings.get');
    expect(handler.mock.calls[2]![1].client.id).toBe(`page:${event.sender.id}.2`);
    expect(handler).not.toHaveBeenCalledWith(undefined, expect.objectContaining({ sender: expect.anything() })); // never the WebContents itself
  });

  it('answers settings.set({ theme: "sepia" }) with invalid_input and never calls the handler', async () => {
    const handler = vi.fn(() => LIGHT);
    router.registerMainHandler('settings.set', handler);
    const result = await invoke(appWindow(), 'settings.set', { theme: 'sepia' });
    expect(result).toMatchObject({ ok: false, error: { code: 'invalid_input', issues: [{ path: ['theme'] }] } });
    expect(handler).not.toHaveBeenCalled();
  });

  it('refuses an invoke from a frame whose URL origin is not the app’s with forbidden_sender', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const handler = vi.fn(() => LIGHT);
    router.registerMainHandler('settings.get', handler);
    const result = await invoke(appWindow('https://evil.example/'), 'settings.get');
    expect(result).toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
    expect(handler).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('refuses a subframe of the app window, a frame gone before dispatch, and a sender that is not a window', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    router.registerMainHandler('settings.get', () => LIGHT);
    const top = appWindow();
    const subframe = { sender: top.sender, senderFrame: { url: DEV_URL, parent: top.senderFrame } };
    const gone = { sender: top.sender, senderFrame: null };
    const stray = { sender: {}, senderFrame: { url: DEV_URL, parent: null } };
    for (const event of [subframe, gone, stray]) {
      await expect(invoke(event, 'settings.get')).resolves.toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
    }
  });

  it('accepts file: frames in production and refuses the dev origin there', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await load('file:///Applications/MAWS.app/Contents/Resources/app.asar/out/renderer/index.html');
    router.registerMainHandler('settings.get', () => LIGHT);
    const packaged = appWindow('file:///Applications/MAWS.app/Contents/Resources/app.asar/out/renderer/index.html');
    await expect(invoke(packaged, 'settings.get')).resolves.toEqual({ ok: true, value: LIGHT });
    await expect(invoke(appWindow(DEV_URL), 'settings.get')).resolves.toMatchObject({ error: { code: 'forbidden_sender' } });
  });

  // UX wave U6e: the origin test moved to ./app-origin.ts, which the guard's predicate shares; the sender check answers each
  // kind of address exactly as before the move, an address that does not parse included
  it('answers the origin test as before: the built app’s file: page, the dev origin, another origin and an address that does not parse', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const BUILT = 'file:///Applications/MAWS.app/Contents/Resources/app.asar/out/renderer/index.html';
    const table: [appUrl: string, frameUrl: string, accepted: boolean][] = [
      [BUILT, BUILT, true],
      [BUILT, 'file:///Applications/MAWS.app/Contents/Resources/app.asar/out/renderer/index.html#/settings', true],
      [BUILT, DEV_URL, false],
      [BUILT, 'not an address', false],
      [DEV_URL, DEV_URL, true],
      [DEV_URL, 'http://localhost:5173/index.html?session=1', true],
      [DEV_URL, 'https://evil.example/', false],
      [DEV_URL, 'http://localhost:5174/', false],
      [DEV_URL, 'not an address', false],
      [DEV_URL, '', false],
    ];
    for (const [appUrl, frameUrl, accepted] of table) {
      await load(appUrl);
      router.registerMainHandler('settings.get', () => LIGHT);
      const answer = await invoke(appWindow(frameUrl), 'settings.get');
      expect(answer, `${frameUrl} under ${appUrl}`).toEqual(accepted ? { ok: true, value: LIGHT } : { ok: false, error: { code: 'forbidden_sender', message: 'settings.get may only be invoked by the app window' } });
    }
    // a top frame whose URL cannot be read answers as an address that does not parse did, under either app URL
    for (const appUrl of [BUILT, DEV_URL]) {
      await load(appUrl);
      router.registerMainHandler('settings.get', () => LIGHT);
      const event = appWindow(appUrl);
      Object.defineProperty(event.senderFrame, 'url', {
        get() {
          throw new Error('Render frame was disposed before WebFrameMain could be accessed');
        },
      });
      await expect(invoke(event, 'settings.get'), `a throwing URL under ${appUrl}`).resolves.toEqual({ ok: false, error: { code: 'forbidden_sender', message: 'settings.get may only be invoked by the app window' } });
    }
  });

  it('answers host-owned commands with host_unavailable when no supervisor is passed', async () => {
    await expect(invoke(appWindow(), 'engine.ping')).resolves.toMatchObject({
      ok: false,
      error: { code: 'host_unavailable' },
    });
    await expect(invoke(appWindow(), 'pty.write', { ptyId: 'p1', data: 'x' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'host_unavailable' },
    });
  });

  it('refuses main-only engine configuration even from the app top frame, before interception or host dispatch', async () => {
    const dispatch = vi.fn(async () => ({ ok: true as const, value: undefined }));
    await load(DEV_URL, dispatch);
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
    const { isBridgedCommandName } = await import('@shared/ipc/names');
    expect(isBridgedCommandName('engine.configure')).toBe(false);
  });

  // P3-F (artifact-protocol finding 6): the answer to the host's export request is main's export service's alone, so a
  // window that saw the request cannot settle it first
  it('refuses a window’s maws.artifact.exported before host dispatch', async () => {
    const dispatch = vi.fn<HostDispatch>(async () => ({ ok: true, value: { outcome: 'delivered' } }));
    await load(DEV_URL, dispatch);
    const fabricated = { appSessionId: 'app-1', requestId: 'mcp-export', answer: { ok: false, error: 'fabricated' } };
    await expect(invoke(appWindow(), 'maws.artifact.exported', fabricated)).resolves.toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('hands a host dispatcher the owner, the name and the validated input', async () => {
    const dispatch = vi.fn(async () => ({ ok: true as const, value: { pid: 7, uptimeMs: 1, hostVersion: '0' } }));
    await load(DEV_URL, dispatch);
    await expect(invoke(appWindow(), 'engine.ping')).resolves.toEqual({
      ok: true,
      value: { pid: 7, uptimeMs: 1, hostVersion: '0' },
    });
    const spawn = { appSessionId: 'a1', label: 'terminal-1', cwd: '/', cols: 80, rows: 24 };
    await invoke(appWindow(), 'pty.spawn', spawn);
    expect(dispatch.mock.calls).toEqual([
      ['engine-host', 'engine.ping', undefined],
      ['pty-host', 'pty.spawn', spawn],
    ]);
  });

  it('answers internal, and logs, when the host dispatcher rejects instead of answering', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await load(DEV_URL, async () => {
      throw new Error('port closed');
    });
    await expect(invoke(appWindow(), 'engine.ping')).resolves.toEqual({
      ok: false,
      error: { code: 'internal', message: 'port closed' },
    });
    expect(log).toHaveBeenCalledOnce();
  });

  it('answers internal when a main-owned command has no handler yet', async () => {
    await expect(invoke(appWindow(), 'engine.hostState')).resolves.toMatchObject({
      ok: false,
      error: { code: 'internal', message: 'no main handler registered for engine.hostState' },
    });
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
      throw new router.CommandFailure({ code: 'timeout', message: 'engine-host did not answer session.replay.launch within 10 s' });
    });
    await expect(invoke(appWindow(), 'settings.get')).resolves.toEqual({
      ok: false,
      error: { code: 'timeout', message: 'engine-host did not answer session.replay.launch within 10 s' },
    });
    expect(log).not.toHaveBeenCalled();
  });
  // end C4

  // C9 block begin: pty.openLink, main-owned, through the one scheme-checked shell.openExternal
  it('opens an http(s) or mailto link from pty.openLink and refuses any other scheme with opened false', async () => {
    (await import('../pty-links')).registerPtyOpenLink(); // against the router module load() just imported
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(invoke(appWindow(), 'pty.openLink', { url: 'https://example.com/a?b=1' })).resolves.toEqual({ ok: true, value: { opened: true } });
    await expect(invoke(appWindow(), 'pty.openLink', { url: 'mailto:owner@example.com' })).resolves.toEqual({ ok: true, value: { opened: true } });
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'x-apple.systempreferences:com.apple.preference']) {
      await expect(invoke(appWindow(), 'pty.openLink', { url })).resolves.toEqual({ ok: true, value: { opened: false } });
    }
    expect(electron.opened).toEqual(['https://example.com/a?b=1', 'mailto:owner@example.com']);
    expect(warn).toHaveBeenCalledTimes(3);
  });
  // C9 block end

  it('refuses a handler for a host-owned command or a second handler for the same command', () => {
    expect(() => router.registerMainHandler('engine.ping' as never, () => ({}) as never)).toThrow(
      'engine.ping is owned by engine-host, not main',
    );
    router.registerMainHandler('settings.get', () => LIGHT);
    expect(() => router.registerMainHandler('settings.get', () => LIGHT)).toThrow('already registered');
  });

  // P5 O1 M5: the router reads "bridged" as the registry's commands less `mainOnly`; for production that is exactly the
  // preload's bridged set
  it('treats as bridged exactly the names the preload bridges', async () => {
    const { REGISTRY } = await import('@shared/ipc/registry');
    const { isBridgedCommandName } = await import('@shared/ipc/names');
    const bridged = Object.keys(REGISTRY.commands).filter((name) => !REGISTRY.mainOnly.has(name));
    expect(bridged.sort()).toEqual(Object.keys(REGISTRY.commands).filter(isBridgedCommandName).sort());
  });

  // P5 O1 M5 (machine-forward.test.ts drives a fixture namespace); P5 O3-D M1: the spine's commands are `machine`-owned
  it('refuses a machine handler for a command not owned by machine, and a main handler for one that is', () => {
    expect(() => router.registerMainHandler('session.list', () => ({ sessions: [], revision: 0 }))).toThrow('session.list is owned by machine, not main');
    expect(() => router.registerMachineHandler('settings.get', () => LIGHT)).toThrow('settings.get is owned by main, not machine');
    expect(() => router.registerMachineHandler('engine.ping', () => ({}) as never)).toThrow('engine.ping is owned by engine-host, not machine');
  });

  // P5 O3-D M1 (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §I): the spine's commands retagged
  // `machine` are answered by the embedded binding on either shape until M5, each output checked as a host runtime checks
  // it before answering
  describe('the embedded machine binding over a retagged command', () => {
    it('answers session.list through its machine handler, with the asker and the local machine', async () => {
      const handler = vi.fn(() => ({ sessions: [], revision: 4 }));
      router.registerMachineHandler('session.list', handler);
      const event = appWindow();
      await expect(invoke(event, 'session.list', { includeArchived: true })).resolves.toEqual({ ok: true, value: { sessions: [], revision: 4 } });
      expect(handler).toHaveBeenCalledWith({ includeArchived: true }, { client: expect.objectContaining({ id: `page:${event.sender.id}.1` }), target: LOCAL });
    });

    it('answers internal, and logs, when the handler’s output fails the registry, as a host runtime would', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      router.registerMachineHandler('session.list', () => ({ sessions: [], revision: 'four' }) as never);
      await expect(invoke(appWindow(), 'session.list', {})).resolves.toMatchObject({ ok: false, error: { code: 'internal' } });
      expect(log).toHaveBeenCalledWith('[ipc] session.list produced an invalid output', expect.any(Array));
    });

    it('answers internal for a retagged command with no handler, as for any machine command', async () => {
      await expect(invoke(appWindow(), 'session.get', { appSessionId: 'app-1' })).resolves.toEqual({ ok: false, error: { code: 'internal', message: 'no machine handler registered for session.get' } });
    });
  });

  // P5 O3-D M1 (Interfaces §I): what only main or mawsd sends is refused from a window before any handler or host
  it('refuses a window every command O3-D makes main-only, before any handler or host dispatch', async () => {
    const dispatch = vi.fn<HostDispatch>(async () => ({ ok: true, value: undefined }));
    await load(DEV_URL, dispatch);
    const names = ['session.follow', 'session.visible', 'library.fileLinkedPaths', 'machine.client', 'clientPort.answer', 'machine.op', 'machine.opQuery', 'host.attachment', 'fs.scan', 'fs.bind', 'fs.unbind', 'maws.artifact.captured', 'maws.download.recorded'];
    const { isBridgedCommandName } = await import('@shared/ipc/names');
    for (const name of names) {
      expect(isBridgedCommandName(name), `${name} is bridged by the preload`).toBe(false);
      await expect(invoke(appWindow(), name, {}), name).resolves.toEqual({ ok: false, error: { code: 'forbidden_sender', message: `${name} may only be invoked by main` } });
    }
    expect(dispatch).not.toHaveBeenCalled();
  });

  describe('interceptCommand (C5 stub source seam)', () => {
    it('is consulted before the handler for exactly the intercepted name, and removed by its disposer', async () => {
      const machine = vi.fn(() => ({ digests: [] }));
      const stub = vi.fn(() => ({ sessions: [], revision: 7 }));
      router.registerMachineHandler('session.digests', machine); // P5 O3-D M1: the spine's, `machine`-owned
      const dispose = router.interceptCommand('session.list', stub);
      await expect(invoke(appWindow(), 'session.list', {})).resolves.toEqual({ ok: true, value: { sessions: [], revision: 7 } });
      await expect(invoke(appWindow(), 'session.digests')).resolves.toEqual({ ok: true, value: { digests: [] } });
      expect(stub).toHaveBeenCalledWith({}, { client: expect.objectContaining({ id: expect.stringMatching(/^page:\d+\.1$/) }), target: LOCAL });
      dispose();
      await expect(invoke(appWindow(), 'session.list', {})).resolves.toMatchObject({ ok: false, error: { code: 'internal' } });
    });

    it('shadows a registered handler and the host dispatcher alike', async () => {
      const host = vi.fn(async () => ({ ok: true as const, value: { outcome: 'not_pending' as const } }));
      await load(DEV_URL, host);
      router.interceptCommand('session.answer', () => ({ outcome: 'delivered' }));
      const answer = { kind: 'permission', decision: 'allow', scope: 'once' };
      await expect(invoke(appWindow(), 'session.answer', { appSessionId: 'a', requestId: 'r', answer })).resolves.toEqual({
        ok: true,
        value: { outcome: 'delivered' },
      });
      expect(host).not.toHaveBeenCalled();
      const handler = vi.fn(() => ({ sessions: [], revision: 0 }));
      router.registerMachineHandler('session.list', handler);
      router.interceptCommand('session.list', () => ({ sessions: [], revision: 9 }));
      await expect(invoke(appWindow(), 'session.list', {})).resolves.toMatchObject({ value: { revision: 9 } });
      expect(handler).not.toHaveBeenCalled();
    });

    it('still checks the sender and the input first', async () => {
      const stub = vi.fn(() => ({ sessions: [], revision: 0 }));
      router.interceptCommand('session.list', stub);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await expect(invoke(appWindow('https://evil.example/'), 'session.list', {})).resolves.toMatchObject({ error: { code: 'forbidden_sender' } });
      await expect(invoke(appWindow(), 'session.list', { includeArchived: 'yes' })).resolves.toMatchObject({ error: { code: 'invalid_input' } });
      expect(stub).not.toHaveBeenCalled();
    });

    it('refuses a second interceptor for the same name', () => {
      router.interceptCommand('attention.list', () => []);
      expect(() => router.interceptCommand('attention.list', () => [])).toThrow('already intercepted');
    });
  });

  // P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §F, D24): the seam before the owner switch,
  // on both shapes, for the window report and the delivery cancel
  describe('beforeCommand', () => {
    const ART = '11111111-1111-4111-8111-111111111111';
    const LEASE = '66666666-6666-4666-8666-666666666666';
    const runId = '55555555-5555-4555-8555-555555555555';

    it('runs for the named commands alone, with the validated input and the asker, then continues to the embedded handler', async () => {
      const order: string[] = [];
      router.registerMachineHandler('connectors.open', () => {
        order.push('handler');
        return { leaseId: LEASE };
      });
      router.registerMachineHandler('connectors.close', () => ({ closed: true }));
      const hook = vi.fn(async () => {
        order.push('hook');
        return undefined;
      });
      router.beforeCommand(['connectors.open'], hook);
      const event = appWindow();
      await expect(invoke(event, 'connectors.open', { artifactId: ART })).resolves.toEqual({ ok: true, value: { leaseId: LEASE } });
      expect(order).toEqual(['hook', 'handler']);
      expect(hook).toHaveBeenCalledWith('connectors.open', { artifactId: ART }, expect.objectContaining({ id: `page:${event.sender.id}.1` }));
      await invoke(event, 'connectors.close', { leaseId: LEASE });
      expect(hook).toHaveBeenCalledOnce(); // not named
      await expect(invoke(event, 'connectors.open', { artifactId: 'not an id' })).resolves.toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      expect(hook).toHaveBeenCalledOnce(); // an invalid input never reaches it
    });

    it('waits for the hook before forwarding to the machine host, on the host binding too', async () => {
      const dispatchToHost = vi.fn<HostDispatch>(async () => ({ ok: true, value: { leaseId: LEASE } }));
      vi.resetModules();
      electron.handlers.clear();
      router = await import('./router');
      router.installRouter({ appUrl: DEV_URL, local: LOCAL, dispatchToHost, machine: { kind: 'host' } });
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
      const { mainClient } = await import('./clients');
      await expect(router.invokeOwn('delivery.cancel', { runId }, { client: mainClient, target: LOCAL })).resolves.toEqual({ ok: true, value: { cancelled: true } });
      expect(handler).not.toHaveBeenCalled();
      expect(later).not.toHaveBeenCalled();
    });

    it('runs hooks in order until one answers, and its disposer removes it alone', async () => {
      router.registerMachineHandler('delivery.cancel', () => ({ cancelled: false }));
      const first = vi.fn(async () => undefined);
      const dispose = router.beforeCommand(['delivery.cancel'], first);
      const second = vi.fn(async () => undefined);
      router.beforeCommand(['delivery.cancel'], second);
      await expect(invoke(appWindow(), 'delivery.cancel', { runId })).resolves.toEqual({ ok: true, value: { cancelled: false } });
      expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 1]);
      dispose();
      await invoke(appWindow(), 'delivery.cancel', { runId });
      expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 2]);
    });

    it('answers a hook’s throw as a handler’s, and is not consulted for a command an interceptor shadows', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const handler = vi.fn(() => ({ cancelled: false }));
      router.registerMachineHandler('delivery.cancel', handler);
      const off = router.beforeCommand(['delivery.cancel'], async () => {
        throw new router.CommandFailure({ code: 'timeout', message: 'too slow' });
      });
      await expect(invoke(appWindow(), 'delivery.cancel', { runId })).resolves.toEqual({ ok: false, error: { code: 'timeout', message: 'too slow' } });
      off();
      const broken = vi.fn(async () => {
        throw new Error('broke');
      });
      router.beforeCommand(['delivery.cancel'], broken);
      await expect(invoke(appWindow(), 'delivery.cancel', { runId })).resolves.toEqual({ ok: false, error: { code: 'internal', message: 'broke' } });
      expect(handler).not.toHaveBeenCalled();
      router.interceptCommand('delivery.cancel', () => ({ cancelled: true }));
      await expect(invoke(appWindow(), 'delivery.cancel', { runId })).resolves.toEqual({ ok: true, value: { cancelled: true } });
      expect(broken).toHaveBeenCalledOnce();
    });
  });
  // UX wave U11g (docs/doperpowers/plans/2026-11-14-ux-wave-U11g-custom-connector.md, R2): a custom connector's entry
  // refused for a value too long, and for a control character in a value, is answered with an error that, like every
  // line logged meanwhile, holds no part of the value
  it('refuses connectors.addJson for a value too long or holding a control character without echoing the value', async () => {
    const logged = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const dispatch = vi.fn<HostDispatch>(async () => ({ ok: true, value: { opId: 'op-1' } }));
    await load(DEV_URL, dispatch);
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
      await load(DEV_URL, undefined, remote);
      const guard = vi.fn((_name: unknown, _input: unknown, context: MainContext) => (context.target === OTHER ? REFUSED : undefined));
      router.guardCommand(['session.list', 'attention.pendingNavigate'], guard);
      await expect(invoke(appWindow(), 'session.list', {}, OTHER)).resolves.toEqual({ ok: false, error: REFUSED });
      await expect(invoke(appWindow(), 'session.list', {}, { machine: OTHER, session: 'app-1' })).resolves.toEqual({ ok: false, error: REFUSED });
      await expect(invoke(appWindow(), 'attention.pendingNavigate', undefined, OTHER)).resolves.toEqual({ ok: false, error: REFUSED });
      expect(remote).not.toHaveBeenCalled();
      expect(guard).toHaveBeenCalledTimes(3);
    });

    it('stands before a hook and an interceptor of the same name and before the machine host; its disposer removes it', async () => {
      const dispatchToHost = vi.fn<HostDispatch>(async () => ({ ok: true, value: { leaseId: LEASE } }));
      vi.resetModules();
      electron.handlers.clear();
      router = await import('./router');
      router.installRouter({ appUrl: DEV_URL, local: LOCAL, dispatchToHost, machine: { kind: 'host' } });
      const hook = vi.fn(async () => undefined);
      router.beforeCommand(['connectors.open'], hook);
      const dispose = router.guardCommand(['connectors.open'], () => REFUSED);
      await expect(invoke(appWindow(), 'connectors.open', { artifactId: ART })).resolves.toEqual({ ok: false, error: REFUSED });
      expect(hook).not.toHaveBeenCalled();
      expect(dispatchToHost).not.toHaveBeenCalled();
      const intercepted = vi.fn(() => ({ leaseId: LEASE }));
      const stopIntercepting = router.interceptCommand('connectors.open', intercepted);
      await expect(invoke(appWindow(), 'connectors.open', { artifactId: ART })).resolves.toEqual({ ok: false, error: REFUSED });
      expect(intercepted).not.toHaveBeenCalled();
      stopIntercepting();
      dispose();
      await expect(invoke(appWindow(), 'connectors.open', { artifactId: ART })).resolves.toEqual({ ok: true, value: { leaseId: LEASE } });
      expect(hook).toHaveBeenCalledOnce();
      expect(dispatchToHost).toHaveBeenCalledOnce();
    });

    it('holds for dispatchLocal and invokeOwn as for a page', async () => {
      const { mainClient } = await import('./clients');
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

    it('asks every guard of a name in order until one refuses, and each disposer removes its own alone', async () => {
      router.registerMachineHandler('connectors.open', () => ({ leaseId: LEASE }));
      const first = vi.fn(() => undefined);
      const disposeFirst = router.guardCommand(['connectors.open'], first);
      const second = vi.fn(() => REFUSED);
      const disposeSecond = router.guardCommand(['connectors.open'], second);
      const third = vi.fn(() => undefined);
      router.guardCommand(['connectors.open'], third);
      await expect(invoke(appWindow(), 'connectors.open', { artifactId: ART })).resolves.toEqual({ ok: false, error: REFUSED });
      expect([first, second, third].map((guard) => guard.mock.calls.length)).toEqual([1, 1, 0]);
      disposeSecond();
      await expect(invoke(appWindow(), 'connectors.open', { artifactId: ART })).resolves.toEqual({ ok: true, value: { leaseId: LEASE } });
      disposeFirst();
      await invoke(appWindow(), 'connectors.open', { artifactId: ART });
      expect([first, second, third].map((guard) => guard.mock.calls.length)).toEqual([2, 1, 2]);
    });

    it('answers any throw of a guard as internal, logged, forwarding nothing: a plain error and both typed failures alike', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { HostCommandError } = await import('@shared/host/runtime');
      const open = vi.fn(() => ({ leaseId: LEASE }));
      router.registerMachineHandler('connectors.open', open);
      const throws: unknown[] = [
        new Error('the guard broke'),
        new router.CommandFailure({ code: 'host_unavailable', message: 'the guard broke' }),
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
  beforeEach(async () => {
    await load();
  });

  it('refuses a window every main-only peers.* command forbidden_sender, before any handler', async () => {
    const { MAIN_ONLY_COMMANDS } = await import('@shared/ipc/names');
    const mainOnly = MAIN_ONLY_COMMANDS.filter((name) => name.startsWith('peers.'));
    expect(mainOnly).toEqual(['peers.listing', 'peers.fresh', 'peers.history', 'peers.hold', 'peers.dirty', 'peers.send', 'peers.seen']);
    const handler = vi.fn(() => undefined);
    const SESSION = '6d000000-0000-4000-8000-000000000002';
    const inputs: Record<string, unknown> = { 'peers.hold': { on: true }, 'peers.dirty': { why: 'arrival' }, 'peers.send': { session: SESSION, text: 'hello' }, 'peers.seen': { session: SESSION, id: 'ebd5fd84' } }; // M4: the wake's send and receipt
    for (const name of mainOnly) router.registerMachineHandler(name as never, handler as never);
    for (const name of mainOnly) await expect(invoke(appWindow(), name, inputs[name]), name).resolves.toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
    expect(handler).not.toHaveBeenCalled();
  });

  it('gives no window command a field that names a session other than its appSessionId', async () => {
    const { NAMES } = await import('@shared/ipc/names');
    const { REGISTRY } = await import('@shared/ipc/registry');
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

  it('answers a window’s peers.* for a session of another machine here, with that machine as ctx.target', async () => {
    const remote = vi.fn<RemoteDispatch>(async () => ({ ok: true, value: undefined }));
    await load(DEV_URL, undefined, remote);
    const targets: string[] = [];
    router.registerMainHandler('peers.list', (_input, context) => (targets.push(context.target), { ok: true, revision: 0, readAt: 'now', spawner: null, spawned: [] }));
    router.registerMainHandler('peers.touch', (_input, context) => void targets.push(context.target));
    await expect(invoke(appWindow(), 'peers.list', { appSessionId: 'app-1' }, OTHER)).resolves.toEqual({ ok: true, value: { ok: true, revision: 0, readAt: 'now', spawner: null, spawned: [] } });
    await expect(invoke(appWindow(), 'peers.touch', { appSessionId: 'app-1' }, OTHER)).resolves.toEqual({ ok: true, value: undefined });
    router.registerMainHandler('peers.standing', (_input, context) => (targets.push(context.target), { standing: 'stopped' as const })); // M3
    await expect(invoke(appWindow(), 'peers.standing', { appSessionId: 'app-1' }, OTHER)).resolves.toEqual({ ok: true, value: { standing: 'stopped' } });
    // M4: main refuses another machine's wake itself, never handing it to that machine
    router.registerMainHandler('peers.wake', (_input, context) => (targets.push(context.target), { outcome: 'refused' as const, words: 'no', id: null }));
    router.registerMainHandler('peers.receipt', (_input, context) => (targets.push(context.target), { seen: false }));
    await expect(invoke(appWindow(), 'peers.wake', { appSessionId: 'app-1', session: '6d000000-0000-4000-8000-000000000002', text: 'hello' }, OTHER)).resolves.toEqual({ ok: true, value: { outcome: 'refused', words: 'no', id: null } });
    await expect(invoke(appWindow(), 'peers.receipt', { appSessionId: 'app-1', id: 'ebd5fd84' }, OTHER)).resolves.toEqual({ ok: true, value: { seen: false } });
    expect(targets).toEqual([OTHER, OTHER, OTHER, OTHER, OTHER]);
    expect(remote).not.toHaveBeenCalled();
  });
});

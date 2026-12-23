import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import type { ClientRef } from '@shared/ipc/client'; // UX wave U5a
import { THREAD_FROM_ONE_COMMENT } from '@shared/side/copy'; // UX wave U5a
import type { BeforeHook, CommandGuard } from './ipc/router'; // UX wave U5a; U6e: CommandGuard
import { SIDE_THREAD_MORE_MINOR } from './machines/side-thread-peer'; // UX wave U5a

// P5 O3-D M5b (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, acceptance 3; Interfaces §F, §G): main's root.
// Loads the real `src/main/index.ts` as src/main/lifecycle.test.ts does (the same fakes), with the launch settled on
// `mawsd`: main binds `machine` as `host`, reads the spine through its mirror and the machine half through its settings
// mirror, and stops the mirror at will-quit. P5 O15 M2: that main composes none of the machine's services (no spine, no
// spine.lock, no checkouts) is no longer a branch to test here but the import graph's, held by lint rule B
// (test/services/boundary.test.ts) and the bundle check on main's graph (src/engine-host/bundle-guard.test.ts).
const fake = vi.hoisted(() => {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  const windows: object[] = [];
  const daemon = { peer: null as { minor: number } | null }; // UX wave U5a: the attached daemon's welcome, as a hook reads it
  const hosts = { start: vi.fn(async () => {}), stop: vi.fn(), dispatch: vi.fn(), onState: vi.fn(() => () => {}) /* E3: the dataset holds follow the host's state */, onEvent: vi.fn(() => () => {}) /* P4-AGG M2: the catalog hears plugins.changed */, snapshot: () => ({ state: 'down', pid: null }), servedFd: () => null /* P5 O5 M5: the cua relay reads the machine link */, streaming: () => false, onStreaming: (owner: string) => (streamingOwners.push(owner), () => {}) /* P5 O4 M2: the app's connectors follow the machine host */, peer: () => daemon.peer /* UX wave U5a: the hooks before the owner switch read the welcome */ };
  const streamingOwners: string[] = [];
  const appPath = `/tmp/maws-lifecycle-test-app-${process.pid}`;
  const app = {
    on(event: string, listener: (...args: unknown[]) => void) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return app;
    },
    whenReady: () => Promise.resolve(),
    requestSingleInstanceLock: () => true,
    hasSingleInstanceLock: () => true,
    getPath: () => '/tmp/maws-lifecycle-test',
    getVersion: () => '0.0.0-test', // P4-AGG M2: the catalog's user agent
    getAppPath: () => appPath, // E11 F2b: where the development build of main is read from (`out/main/index.js`)
    isPackaged: false,
    setPath: vi.fn(),
    commandLine: { appendSwitch: vi.fn(), getSwitchValue: vi.fn(() => '') }, // P3-F1: Electron's answer for a switch not given
    quit: vi.fn(),
    exit: vi.fn(),
  };
  // an event as Electron passes one (will-quit's is held by a step's promise: P5 O8 M2's rows cache)
  const emit = (event: string) => (listeners.get(event) ?? []).forEach((listener) => listener({ preventDefault: () => {} }));
  return { listeners, windows, hosts, daemon, streamingOwners, app, appPath, emit, createWindow: vi.fn(() => void windows.push({})), showMessageBox: vi.fn(async () => ({ response: 1 })) };
});

vi.mock('electron', () => {
  const display = { workArea: { x: 0, y: 0, width: 1440, height: 900 } };
  return {
    app: fake.app,
    BrowserWindow: { getAllWindows: () => fake.windows },
    dialog: { showMessageBox: fake.showMessageBox }, // E11 F2b
    screen: { getAllDisplays: () => [display], getPrimaryDisplay: () => display },
    powerMonitor: { on: vi.fn(), off: vi.fn() }, // P5 O8 M1: the Registry feed's wake and unlock probes; P5 O15 M2b: the wake source's, off at shutdown
    systemPreferences: { promptTouchID: vi.fn() }, // P5 O7 M2: the step-up sheet's Touch ID, behind the confirm every signer takes
  };
});
const daemonWatch = { status: () => null, refresh: () => {}, onStatus: () => () => {} };
vi.mock('./hosts', () => ({ createHosts: () => ({ hosts: fake.hosts, daemon: daemonWatch }), prepareLaunch: () => ({ ok: true, launch: { daemon: 'private' } }), refuseTestLaunchOnDefaultProfile: () => {} }));
const mirrors = vi.hoisted(() => ({
  spine: [] as unknown[], settings: [] as unknown[], stop: vi.fn(), // stop is called in its own case
  // P5 O3-E M2: what the router's forwards reach (plain records: the suite clears mocks between cases)
  forwards: [] as unknown[][], watched: [] as unknown[][],
  forwarded: (...args: unknown[]) => void mirrors.forwards.push(args),
  watches: { owns: (name: string) => name === 'git.watch' || name === 'git.unwatch', dispatch: async (...args: unknown[]) => (mirrors.watched.push(args), { ok: true, value: undefined }) },
}));
vi.mock('./sessions/daemon-spine', () => ({
  startDaemonSpine: (options: unknown) => {
    mirrors.spine.push(options);
    return { view: { on: () => () => {}, unavailable: () => 'the machine daemon is connecting', record: () => null, records: () => [], projects: () => [], projectRows: () => [], intents: () => [] }, forwarded: mirrors.forwarded, watches: mirrors.watches /* P5 O3-E */, stop: mirrors.stop };
  },
}));
vi.mock('./client/machine-settings-mirror', () => ({ createMachineSettingsMirror: (options: unknown) => (mirrors.settings.push(options), { state: () => ({}), update: vi.fn(), onChange: () => () => {}, stop: vi.fn() }) }));
vi.mock('./windows', () => ({ appWindows: () => fake.windows })); // E2: the app-window registry `activate` reads
vi.mock('./browser', () => ({ startBrowser: () => ({ stop: vi.fn(), partitions: {} /* E4b */, cua: { relay: vi.fn() } /* P5 O5 M5: the daemon's relay pass */ }) })); // E4a: the in-app browser's main side
vi.mock('./artifacts', () => ({ registerStoreSchemes: vi.fn() /* M7 */, installStorePolicies: vi.fn() /* P3-L M6b: E2's startDeliverables' policies */, startArtifacts: () => ({ stop: vi.fn(), exporters: { register: () => () => {} } /* P3-B: the document exporters register here */ }) })); // P3-A: the artifact store's main side
vi.mock('./presentations/present', () => ({ registerPresenter: vi.fn(() => ({ end: vi.fn() })) })); // P3-C M6: the presenter's windows
vi.mock('./browser/import', () => ({ ImportedProfiles: { open: () => ({ list: () => [] }) }, sweepBrowserImports: vi.fn(), startBrowserImport: () => ({ stop: vi.fn() }) })); // E4b: the Chrome import's main side
const router = vi.hoisted(() => ({ installs: [] as unknown[], before: [] as string[][] /* P5 O4 M2 */, hooks: [] as [string[], BeforeHook][] /* UX wave U5a */, guards: [] as { names: string[]; guard: CommandGuard; installed: number }[] /* UX wave U6e */ })); // plain records: the suite clears mocks between cases
vi.mock('./ipc/router', () => ({ installRouter: (options: unknown) => void router.installs.push(options), registerMainHandler: vi.fn() /* C3 */, registerMachineHandler: vi.fn() /* P5 O6 M1 */, interceptCommand: vi.fn(), dispatchLocal: vi.fn() /* P5 O6 M3 */, invokeOwn: vi.fn() /* P5 O3-E */, beforeCommand: (names: string[], hook: BeforeHook) => (router.before.push(names), router.hooks.push([names, hook]), () => {}) /* P5 O4 M2; UX wave U5a: the hook too */, guardCommand: (names: string[], guard: CommandGuard) => (router.guards.push({ names, guard, installed: router.installs.length }), () => {}) /* UX wave U6e */, CommandFailure: Error /* C11 */ }));
vi.mock('./machines', () => ({ startMachines: vi.fn(() => ({ dispatch: vi.fn(), serve: vi.fn(), stop: vi.fn(), onRemote: vi.fn(() => () => {}) /* P5 O8 M2: the rows read the roster */ })) })); // P5 O6 M3: no links, no stand-in
vi.mock('./client/settings', () => ({ startSettings: () => ({ state: () => ({ settings: SETTINGS_DEFAULTS_V21, resolvedTheme: 'light' }), onChange: vi.fn(() => vi.fn()) }) })); // P5 O3-A: the client half
// P5 O15 M2: of the library main takes only the command budgets (none here, every name at the host's 10 s); the
// machine's identity is read with no machine.json under the fixed getPath (main binds its ref)
vi.mock('../services/command-budgets', () => ({ COMMAND_BUDGETS_MS: {} }));
vi.mock('./machine/identity', () => ({ readMachineIdentity: vi.fn(() => ({ ref: 'TestMachineRef00000000', name: 'test' })) }));
vi.mock('./window', () => ({ appUrl: 'file:///index.html', createWindow: fake.createWindow, installContentSecurityPolicy: vi.fn(), isDeveloperApp: () => true }));
vi.mock('./ipc/events', () => ({ emit: vi.fn(), onEmitted: vi.fn(() => () => {}) })); // onEmitted: the services bus's taps (P5 O3-C)
vi.mock('./log-file', () => ({ captureMainLog: () => ({ install: () => false }) })); // P5 O15 M2b §H: no wrapped console, no main.log (log-file.test.ts holds the module)
// C5 start: the layout store and the external-link command
vi.mock('./layout/store', () => ({ LayoutFileStore: class { flush() {} get() { return null; } set() {} onChange() { return () => {}; } /* P5 O7 M2: remote lane B follows main.tabs */ }, registerLayoutHandlers: vi.fn() }));
vi.mock('./sessions/panel-lifetime', () => ({ registerChatPanels: () => () => {} }));
vi.mock('./open-external', () => ({ registerOpenExternal: vi.fn() }));
vi.mock('./menu', () => ({ startMenu: vi.fn(), registerMenuHandlers: vi.fn() }));
vi.mock('./window-state', () => ({ restoreWindowState: vi.fn(() => null), trackWindowState: vi.fn() }));
vi.mock('./attention', () => ({ startAttention: vi.fn() }));
vi.mock('./lifecycle/quit-guard', () => ({ installQuitGuard: vi.fn(), askToQuit: vi.fn(), trackUnsavedFiles: vi.fn(() => ({})) /* E5 */ }));
// C5 end
// the login-shell capture main shares with the roots, without a real shell
vi.mock('@shared/host/shell-env', () => ({ SHELL_START_TIMEOUT_MS: 20_000, captureShellEnvironment: () => Promise.resolve({}) }));
// C11 start
vi.mock('./sessions/interest', () => ({ startInterest: () => () => {}, appInterest: () => ({ set: () => new Set(), onChange: () => () => {}, stop: () => {} }) })); // P5 O2 M2: its sibling; P5 O3-C: the app's interest
vi.mock('./widgets/fixture-backend', () => ({ installWidgetBackend: () => null })); // the widget e2e's stand-in, off here
// C11 end
// P5 O8 M1: the org session main makes, its deps kept; backup exclusion stubbed, so no test runs osascript
const org = vi.hoisted(() => ({ deps: [] as Array<{ excludeFromBackup?(path: string): Promise<boolean> }>, exclude: vi.fn<(path: string) => Promise<boolean>>(async () => true) }));
vi.mock('@shared/fs/backup-exclusion', () => ({ excludeFromBackup: org.exclude }));
vi.mock('./org/org-session', async (original) => {
  const real = await original<typeof import('./org/org-session')>();
  return { ...real, createOrgSession: (deps: Parameters<typeof real.createOrgSession>[0]) => (org.deps.push(deps), real.createOrgSession(deps)) };
});

beforeAll(async () => {
  vi.stubGlobal('__MAWS_VERSION__', '0.0.0');
  vi.stubGlobal('__MAWS_BUILD__', { commit: 'test0000', builtAt: '2026-10-08T00:00:00.000Z' });
  await import('./app');
  await new Promise((resolve) => setImmediate(resolve)); // let `whenReady().then(...)` run, and the start it waits for
});

describe('main’s root on mawsd', () => {
  it('binds `machine` as `host` and reads the spine and the machine half through their mirrors', () => {
    expect(router.installs).toEqual([expect.objectContaining({ machine: { kind: 'host', daemonRenders: expect.any(Function) /* P5 O5 M4: router.test drives it */, daemonDelivers: expect.any(Function) /* P5 O7 M5c: likewise */ } })]);
    expect(mirrors.spine).toEqual([expect.objectContaining({ hosts: fake.hosts, daemon: daemonWatch })]);
    expect(mirrors.settings).toEqual([expect.objectContaining({ file: '/tmp/maws-lifecycle-test/machine-settings.json', hosts: fake.hosts })]);
  });

  // P5 O4 M2 (Interfaces §B, §F; D28): the adoption waits for the machine host's first streaming, and each later one resets
  // the windows' leases; the window report stands before a page's lease commands
  it('composes the app’s connectors over the machine host’s streamings and the router’s seam', async () => {
    expect(fake.streamingOwners).toContain('machine');
    expect(router.before).toEqual(expect.arrayContaining([expect.arrayContaining(['connectors.open', 'connectors.call']), ['delivery.cancel']]));
  });

  // UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, decision 9): the sender's guard
  // stands for the outside save and the chooser before the router takes its first command, and refuses an asker that is
  // no app page (main itself here). UX wave U6f (docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md,
  // M2 and Decision Log 25, 26): the list is `APP_PAGE_ONLY`, the four outside acts with the chooser, and a frame's `open`
  // has its guard installed as early; UX wave U6b-4a adds layout.openIn to the list, U11 customization.skillFile, and
  // U6b-4c (R1) the follow of a link
  it('guards the outside acts and layout.openFile for an app page before the router is installed', async () => {
    const { mainClient } = await import('./ipc/clients');
    const { APP_PAGE_ONLY, OPENS_FROM_APP_PAGE_ONLY } = await import('./files/open-file');
    const { commands: pulls } = await import('@shared/ipc/names/pulls');
    expect(APP_PAGE_ONLY, 'the four outside acts, the chooser, Open in, a skill’s file, the follow of a link and every read and act on a pull request').toEqual(['files.readOutside', 'files.listOutside', 'files.chooseOutside', 'files.writeOutside', 'layout.openFile', 'layout.openIn', 'customization.skillFile', 'files.follow', ...pulls]);
    const guards = router.guards.filter(({ names }) => names.includes('files.writeOutside'));
    expect(guards.map(({ names, installed }) => ({ names, installed }))).toEqual([{ names: [...APP_PAGE_ONLY], installed: 0 }]);
    expect(router.guards.filter(({ names }) => names.includes('layout.frameFile')).map(({ names, installed }) => ({ names, installed })), 'a frame’s open, guarded as early').toEqual([{ names: [...OPENS_FROM_APP_PAGE_ONLY], installed: 0 }]);
    expect(guards[0]!.guard('files.writeOutside', {}, { client: mainClient, target: 'LocalMachineRef0000000' as never })).toMatchObject({ code: 'forbidden_sender' });
    // UX wave U6b-4c (X1.1): the follow of a link, asked by main itself
    expect(guards[0]!.guard('files.follow', {}, { client: mainClient, target: 'LocalMachineRef0000000' as never })).toMatchObject({ code: 'forbidden_sender', message: 'files.follow may only be invoked by the app window' });
  });

  // UX wave U5a (Decision Log 52): on the route that carries it, a side thread of several comments that this Mac's daemon
  // predates is refused before it goes; one comment goes on
  it('refuses on the host route a side thread of several comments the attached daemon predates', async () => {
    const hooks = router.hooks.filter(([names]) => names.includes('side.thread.open')).map(([, hook]) => hook);
    expect(hooks).toHaveLength(1);
    const hook = hooks[0]!;
    const page = { id: 'page:3.1' } as unknown as ClientRef;
    const anchor = (n: number) => ({ kind: 'browser-element', locator: `main > h${n}`, label: `Heading ${n}`, pageUrl: 'https://example.com/' });
    const first = { kind: 'comment', anchor: anchor(1), text: 'Shorter.', screenshot: null };
    const several = { appSessionId: 'a1111111-1111-4111-8111-111111111111', from: { ...first, more: [{ anchor: anchor(2), text: 'Bolder.', screenshot: null }] } };
    fake.daemon.peer = { minor: SIDE_THREAD_MORE_MINOR - 1 };
    try {
      expect(await hook('side.thread.open', several, page)).toMatchObject({ ok: false, error: { message: THREAD_FROM_ONE_COMMENT } });
      expect(await hook('side.thread.open', { ...several, from: first }, page)).toBeUndefined();
      fake.daemon.peer = { minor: SIDE_THREAD_MORE_MINOR };
      expect(await hook('side.thread.open', several, page)).toBeUndefined();
    } finally {
      fake.daemon.peer = null;
    }
  });

  // P5 O3-E M2 (Interfaces §E): a page's git.watch and git.unwatch go through the watch replay, never straight to the
  // host; every other forward (files.watch among them) is told to the mirror and the replay, then sent
  it('routes a page’s git.watch through the watch replay and tells every other forward on its way to mawsd', async () => {
    const { dispatchToHost } = router.installs[0] as { dispatchToHost: (owner: string, name: string, input: unknown, client?: unknown) => Promise<unknown> };
    const page = { id: 'page:3.1', onGone: () => () => {} };
    await dispatchToHost('machine', 'git.watch', { directory: '/r' }, page);
    expect(mirrors.watched).toEqual([['git.watch', { directory: '/r' }, page]]);
    expect(mirrors.forwards).toEqual([]);
    expect(fake.hosts.dispatch).not.toHaveBeenCalled();
    await dispatchToHost('machine', 'files.watch', { appSessionId: 's', path: '/r' }, page);
    expect(mirrors.forwards).toEqual([['files.watch', { appSessionId: 's', path: '/r' }, page]]);
    expect(fake.hosts.dispatch).toHaveBeenCalledWith('machine', 'files.watch', { appSessionId: 's', path: '/r' }, page);
  });

  it('stops the mirror at will-quit', () => {
    fake.emit('will-quit');
    expect(mirrors.stop).toHaveBeenCalledOnce();
  });
});

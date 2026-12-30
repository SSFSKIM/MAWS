import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import type { CommandGuard } from './ipc/router'; // UX wave U6e

// P5 O3-D M5b (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, acceptance 3; Interfaces §F, §G): main's root.
// Loads the real `src/main/app.ts` against a fake Electron `app` that records its listeners, with the modules it wires
// (hosts, router, settings, window) replaced and the launch settled on `mawsd`, so what is under test is main's own wiring
// that no other test sees: the guards before the router, the forwards past the watch replay, the org session's backup
// exclusion, and a rebuild said on activate. P5 O15 M2: that main composes none of the machine's services (no spine, no
// spine.lock, no checkouts) is no longer a branch to test here but the import graph's, held by lint rule B
// (test/services/boundary.test.ts) and the bundle check on main's graph (src/engine-host/bundle-guard.test.ts).
const fake = vi.hoisted(() => {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  const windows: object[] = [];
  const hosts = { start: vi.fn(async () => {}), stop: vi.fn(), dispatch: vi.fn(), onState: vi.fn(() => () => {}) /* E3: the dataset holds follow the host's state */, onEvent: vi.fn(() => () => {}) /* P4-AGG M2: the catalog hears plugins.changed */, snapshot: () => ({ state: 'down', pid: null }), servedFd: () => null /* P5 O5 M5: the cua relay reads the machine link */, streaming: () => false, onStreaming: () => () => {} /* P5 O4 M2: the app's connectors follow the machine host */, peer: () => null /* UX wave U5a: the hooks before the owner switch read the welcome */ };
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
  return { listeners, windows, hosts, app, appPath, emit, createWindow: vi.fn(() => void windows.push({})), showMessageBox: vi.fn(async () => ({ response: 1 })) };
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
    safeStorage: {}, // RW6: the store of what waits, which nothing here asks
  };
});
const daemonWatch = { status: () => null, refresh: () => {}, onStatus: () => () => {} };
vi.mock('./hosts', () => ({ createHosts: () => ({ hosts: fake.hosts, daemon: daemonWatch }), prepareLaunch: () => ({ ok: true, launch: { daemon: 'private' } }), refuseTestLaunchOnDefaultProfile: () => {} }));
const mirrors = vi.hoisted(() => ({
  // P5 O3-E M2: what the router's forwards reach (plain records: the suite clears mocks between cases)
  forwards: [] as unknown[][], watched: [] as unknown[][],
  forwarded: (...args: unknown[]) => void mirrors.forwards.push(args),
  watches: { owns: (name: string) => name === 'git.watch' || name === 'git.unwatch', dispatch: async (...args: unknown[]) => (mirrors.watched.push(args), { ok: true, value: undefined }) },
}));
vi.mock('./sessions/daemon-spine', () => ({
  startDaemonSpine: () => {
    return { view: { on: () => () => {}, unavailable: () => 'the machine daemon is connecting', record: () => null, records: () => [], projects: () => [], projectRows: () => [], intents: () => [] }, forwarded: mirrors.forwarded, watches: mirrors.watches /* P5 O3-E */, stop: vi.fn() };
  },
}));
vi.mock('./client/machine-settings-mirror', () => ({ createMachineSettingsMirror: () => ({ state: () => ({}), update: vi.fn(), onChange: () => () => {}, stop: vi.fn() }) }));
vi.mock('./windows', () => ({ appWindows: () => fake.windows })); // E2: the app-window registry `activate` reads
vi.mock('./browser', () => ({ startBrowser: () => ({ stop: vi.fn(), partitions: {} /* E4b */, cua: { relay: vi.fn() } /* P5 O5 M5: the daemon's relay pass */ }) })); // E4a: the in-app browser's main side
vi.mock('./artifacts', () => ({ registerStoreSchemes: vi.fn() /* M7 */, installStorePolicies: vi.fn() /* P3-L M6b: E2's startDeliverables' policies */, startArtifacts: () => ({ stop: vi.fn(), exporters: { register: () => () => {} } /* P3-B: the document exporters register here */ }) })); // P3-A: the artifact store's main side
vi.mock('./presentations/present', () => ({ registerPresenter: vi.fn(() => ({ end: vi.fn() })) })); // P3-C M6: the presenter's windows
vi.mock('./browser/import', () => ({ ImportedProfiles: { open: () => ({ list: () => [] }) }, sweepBrowserImports: vi.fn(), startBrowserImport: () => ({ stop: vi.fn() }) })); // E4b: the Chrome import's main side
const router = vi.hoisted(() => ({ installs: [] as unknown[], guards: [] as { names: string[]; guard: CommandGuard; installed: number }[] /* UX wave U6e */ })); // plain records: the suite clears mocks between cases
vi.mock('./ipc/router', () => ({ installRouter: (options: unknown) => void router.installs.push(options), registerMainHandler: vi.fn() /* C3 */, registerMachineHandler: vi.fn() /* P5 O6 M1 */, interceptCommand: vi.fn(), dispatchLocal: vi.fn() /* P5 O6 M3 */, invokeOwn: vi.fn() /* P5 O3-E */, beforeCommand: vi.fn(() => () => {}) /* P5 O4 M2 */, guardCommand: (names: string[], guard: CommandGuard) => (router.guards.push({ names, guard, installed: router.installs.length }), () => {}) /* UX wave U6e */, CommandFailure: Error /* C11 */ }));
vi.mock('./machines', () => ({ startMachines: vi.fn(() => ({ dispatch: vi.fn(), serve: vi.fn(), stop: vi.fn(), onRemote: vi.fn(() => () => {}) /* P5 O8 M2: the rows read the roster */, departures: { add: vi.fn(), since: vi.fn(async () => null), onMoved: vi.fn(() => () => {}) } /* RW11 H3 */, followSaid: vi.fn(), heard: vi.fn() })) })); // P5 O6 M3: no links, no stand-in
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
vi.mock('./lifecycle/quit-guard', () => ({ installQuitGuard: vi.fn(), askToQuit: vi.fn(), trackUnsavedFiles: vi.fn(() => ({})) /* E5 */, guardWindowClose: vi.fn(), leaveFiles: vi.fn() /* RW9 F3 */ }));
// C5 end
// the login-shell capture main shares with the roots, without a real shell
vi.mock('@shared/host/shell-env', () => ({ captureShellEnvironment: () => Promise.resolve({}), shellEnvironment: () => ({ onAnswer: () => () => {} }) }));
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
  // UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, decision 9): the sender's guard
  // stands for the outside save and the chooser before the router takes its first command, and refuses an asker that is
  // no app page (main itself here). UX wave U6f (docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md,
  // M2 and Decision Log 25, 26): the list is `APP_PAGE_ONLY`, and a frame's `open` has its guard installed as early
  it('guards the outside acts and layout.openFile for an app page before the router is installed', async () => {
    const { mainClient } = await import('./ipc/clients');
    const { APP_PAGE_ONLY, OPENS_FROM_APP_PAGE_ONLY } = await import('./files/open-file');
    const guards = router.guards.filter(({ names }) => names.includes('files.writeOutside'));
    expect(guards.map(({ names, installed }) => ({ names, installed }))).toEqual([{ names: [...APP_PAGE_ONLY], installed: 0 }]);
    // UX wave U6b-4c (R1): the follow of a link writes an admission a save may use, and no list but this one brings it here
    expect(APP_PAGE_ONLY).toContain('files.follow');
    expect(router.guards.filter(({ names }) => names.includes('layout.frameFile')).map(({ names, installed }) => ({ names, installed })), 'a frame’s open, guarded as early').toEqual([{ names: [...OPENS_FROM_APP_PAGE_ONLY], installed: 0 }]);
    expect(guards[0]!.guard('files.writeOutside', {}, { client: mainClient, target: 'LocalMachineRef0000000' as never })).toMatchObject({ code: 'forbidden_sender' });
  });

  // P5 O3-E M2 (Interfaces §E): a page's git.watch and git.unwatch go through the watch replay, never straight to the
  // host; every other forward (files.watch among them) is told to the mirror and the replay, then sent
  it('routes a page’s git.watch through the watch replay and tells every other forward on its way to mawsd', async () => {
    expect(router.installs).toEqual([expect.objectContaining({ machine: expect.objectContaining({ kind: 'host' }) })]);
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

  it('makes the org session with the backup exclusion, so `<userData>/org/` stays out of Time Machine', async () => {
    expect(org.deps).toHaveLength(1);
    expect(await org.deps[0].excludeFromBackup?.('/tmp/maws-lifecycle-test/org')).toBe(true);
    expect(org.exclude).toHaveBeenCalledWith('/tmp/maws-lifecycle-test/org');
  });

  // E11 F2b (plan 2.7b; the owner's actual case): opening the app after a rebuild activates this process; main's bundle
  // on disk written after it started is a newer build, said once per build on disk, and Keep running keeps it running
  it('on activate, a build of main on disk newer than this process offers to quit, once per build on disk', async () => {
    const before = fake.showMessageBox.mock.calls.length;
    fake.emit('activate');
    expect(fake.showMessageBox, 'the bundle it started from (none here) says nothing').toHaveBeenCalledTimes(before);
    const bundle = join(fake.appPath, 'out/main/index.js');
    mkdirSync(dirname(bundle), { recursive: true });
    writeFileSync(bundle, '// rebuilt\n');
    const later = new Date(Date.now() + 3_600_000);
    utimesSync(bundle, later, later);
    try {
      fake.emit('activate');
      expect(fake.showMessageBox).toHaveBeenCalledTimes(before + 1);
      await Promise.resolve();
      expect(fake.app.quit, 'Keep running').not.toHaveBeenCalled();
      fake.emit('activate');
      expect(fake.showMessageBox, 'the same build on disk is said once').toHaveBeenCalledTimes(before + 1);
    } finally {
      rmSync(fake.appPath, { recursive: true, force: true });
    }
  });
});

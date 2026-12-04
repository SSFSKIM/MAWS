// P5 O5 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, Interfaces §E): main's entry runs the bootstrap every mode
// shares, in today's order and before any root loads, then loads the app's root, or (M3) with `--render-host` the render
// host's root and nothing of the app's. A root that fails to load: the app's is rethrown as an uncaught exception, the
// render host's written to stderr at once with exit 70, never left to Electron's dialog.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const order: string[] = [];
// What would make the render host a second instance of the app or show it (acceptance 6): the single-instance lock, the
// app's ready, its events, the Dock and the activation policy, a window, the focus; each recorded if the entry called it
vi.mock('electron', () => ({
  app: {
    setPath: (name: string, path: string) => order.push(`setPath ${name} ${path}`),
    getPath: (name: string) => (name === 'userData' ? '/scratch/profile' : `/${name}`),
    exit: (code: number) => order.push(`exit ${code}`),
    commandLine: { appendSwitch: (name: string, value?: string) => order.push(value === undefined ? `switch ${name}` : `switch ${name} ${value}`), getSwitchValue: () => '' },
    requestSingleInstanceLock: () => (order.push('requestSingleInstanceLock'), true),
    whenReady: () => (order.push('whenReady'), new Promise(() => {})),
    on: (event: string) => order.push(`on ${event}`),
    focus: () => order.push('focus'),
    setActivationPolicy: (policy: string) => order.push(`setActivationPolicy ${policy}`),
    dock: { show: () => order.push('dock.show'), hide: () => order.push('dock.hide') },
  },
  BrowserWindow: class {
    constructor() {
      order.push('BrowserWindow');
    }
  },
}));
vi.mock('node:fs', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:fs')>()), writeSync: (fd: number, text: string) => order.push(`writeSync ${fd} ${text}`) }));
vi.mock('./stdio-guard', () => ({ guardStdio: () => order.push('guardStdio') }));
// The Blink settings are the real module's (ticket 662), so the order below pins the switch's exact value as appended.
vi.mock('./chromium-features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./chromium-features')>()),
  STARTUP_DISABLED_FEATURES: [],
  disableChromiumFeatures: () => order.push('disableChromiumFeatures'),
}));
vi.mock('../render/scheme', () => ({ registerStoreSchemes: () => order.push('registerStoreSchemes') }));
// perf-under-load M0: main's probe, started by the entry for the app alone (the render host's root starts its own)
vi.mock('@shared/perf/load-probe', () => ({ startLoadProbe: (role: string, options: { profileDir: string }) => order.push(`startLoadProbe ${role} ${options.profileDir}`), lineField: () => {}, appProcesses: () => [] }));
// Each root as the test's stand-in, registered afresh before each import (a case may stand in one that fails to load)
function standInRoots(): void {
  vi.doMock('./app', () => {
    order.push('app');
    return {};
  });
  vi.doMock('../render-host/root', () => {
    order.push('render-host root');
    return { runRenderHost: (entryDir: string) => order.push(`runRenderHost ${entryDir}`) };
  });
}

// Ticket 662: Blink's DNS prefetching off, appended by the entry before any root loads (so before `ready`), this value only.
const BLINK_SETTINGS = 'switch blink-settings dnsPrefetchingEnabled=false';
// The Task Board's B7: QUIC off, appended by the entry before any root loads, the real module's list.
const NO_QUIC = 'switch disable-quic';

describe("main's entry", () => {
  const env = { ...process.env };
  const argv = process.argv;
  beforeEach(() => {
    order.length = 0;
    vi.resetModules();
    standInRoots();
    process.env.MAWS_USER_DATA = '/scratch/profile';
    process.env.MAWS_E2E = '1';
  });
  const listeners = process.listeners('SIGUSR1');
  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...env };
    process.argv = argv;
    for (const listener of process.listeners('SIGUSR1')) if (!listeners.includes(listener)) process.off('SIGUSR1', listener);
  });

  it('runs the shared bootstrap, then loads the app root', async () => {
    await import('./index');
    await vi.waitFor(() => expect(order).toContain('app'));
    expect(order).toEqual(['guardStdio', 'setPath userData /scratch/profile', 'switch use-mock-keychain', 'disableChromiumFeatures', BLINK_SETTINGS, NO_QUIC, 'registerStoreSchemes', 'startLoadProbe main /scratch/profile', 'app']);
    expect(process.listenerCount('SIGUSR1')).toBe(listeners.length + 1); // the inspector refusal
    expect(order).not.toContain('render-host root');
  });

  it('with --render-host <profile>, runs the same bootstrap, then the render host’s root and nothing of the app’s (M3)', async () => {
    process.argv = [argv[0]!, 'out/main/index.js', '--render-host', '/scratch/profile'];
    await import('./index');
    await vi.waitFor(() => expect(order).toContain(`runRenderHost ${__dirname}`));
    expect(order).toEqual(['guardStdio', 'setPath userData /scratch/profile', 'switch use-mock-keychain', 'disableChromiumFeatures', BLINK_SETTINGS, NO_QUIC, 'registerStoreSchemes', 'render-host root', `runRenderHost ${__dirname}`]); // the entry's own directory, where mawsd.js is
    expect(order).not.toContain('app');
    expect(process.listenerCount('SIGUSR1')).toBe(listeners.length + 1);
  });

  it('with --render-host, takes no single-instance lock and does no ready, Dock or window work before the root does (acceptance 6)', async () => {
    // the app's lock is its root's (src/main/app.ts, through files/profile-lock.ts), which this mode never loads: the
    // packaged binary run as a render host beside a running app is no second instance of it, and shows nothing
    process.argv = [argv[0]!, '/Applications/MAWS.app/Contents/MacOS/MAWS', '--render-host', '/scratch/profile'];
    await import('./index');
    await vi.waitFor(() => expect(order).toContain(`runRenderHost ${__dirname}`));
    const shown = /^(requestSingleInstanceLock|whenReady|on |focus|setActivationPolicy|dock\.|BrowserWindow)/;
    expect(order.filter((step) => shown.test(step))).toEqual([]);
    expect(order).not.toContain('app');
  });

  // The deferred callbacks the entry hands setImmediate, kept rather than run
  const deferred = () => {
    const callbacks: (() => void)[] = [];
    vi.spyOn(globalThis, 'setImmediate').mockImplementation(((callback: () => void) => (callbacks.push(callback), 0)) as never);
    return callbacks;
  };

  it('rethrows an app root that fails to load as an uncaught exception, as before', async () => {
    vi.doMock('./app', () => {
      throw new Error('app.js would not load');
    });
    const callbacks = deferred();
    await import('./index');
    await vi.waitFor(() => expect(callbacks).toHaveLength(1));
    let thrown: unknown;
    try {
      callbacks[0]!();
    } catch (error) {
      thrown = error;
    }
    // vitest wraps a throwing stand-in's error and keeps it as the cause: the app's own failure, rethrown
    expect(String((thrown as Error | undefined)?.cause)).toMatch(/app\.js would not load/);
    expect(order.filter((step) => step.startsWith('exit') || step.startsWith('writeSync'))).toEqual([]);
  });

  it('with --render-host, writes a root that fails to load to stderr and exits 70, never an uncaught exception (M3)', async () => {
    process.argv = [argv[0]!, 'out/main/index.js', '--render-host', '/scratch/profile'];
    // the root's module failing as it is read, as a chunk whose dependency throws while it loads
    vi.doMock('../render-host/root', () => ({
      get runRenderHost(): never {
        throw new Error('the root chunk would not load');
      },
    }));
    const callbacks = deferred();
    await import('./index');
    await vi.waitFor(() => expect(order).toContain('exit 70'));
    expect(order.slice(-2)).toEqual([expect.stringMatching(/^writeSync 2 \[render-host\] failed: Error: the root chunk would not load\n/), 'exit 70']);
    expect(order[order.length - 2]!.endsWith('\n')).toBe(true);
    expect(callbacks, 'nothing deferred to rethrow').toEqual([]);
    const { EXIT_FAILED } = await vi.importActual<typeof import('../render-host/host')>('../render-host/host');
    expect(EXIT_FAILED, 'the entry names the render host’s own failure code').toBe(70);
  });
});

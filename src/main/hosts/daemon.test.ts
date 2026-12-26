// The launch's outcome (P5 O2 M7, docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M7's Proves; P5 O15 M2,
// docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, Interfaces §A and §C): every row of the table and each of
// a packaged start's four cases, through the real installer and fake unit managers in a scratch home; a test launch on
// the main profile refused before anything; the unit's `mawsd` welcomed; what main's transports alone are given; the build check.
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { daemonPaths } from '@shared/daemon/files';
import { createHostRuntime } from '@shared/host/runtime';
import { writeToken } from '@shared/host/socket-host';
import { SOCKET_PROTOCOL } from '@shared/host/socket-protocol';
import { serveSocketClients } from '@shared/host/socket-server';
import type { HostState } from '@shared/ipc/schema';
import { WIRE_MINOR } from '@shared/ipc/wire';
import { daemonStatus } from '../../../test/support/builders';
import { FakeManagers } from '../../../test/support/fake-units';
import { procStartOf } from '../../engine-host/supervisor-files';
import { HELLO_TIMEOUT_MS, reachMachine } from '../../mawsd/machine-client';
import {
  awaitDaemonWelcome,
  type AwaitDaemonDeps,
  daemonHostSpecs,
  daemonStart,
  resolveLaunch,
  UNAVAILABLE_WHY,
  UNIT_READY_MS,
  unitRunsThisApp,
  watchDaemon,
  type LaunchDeps,
  type LaunchOutcome,
} from './daemon';

let home: string;
let managers: FakeManagers;
const PACKAGED = { runtime: '/Applications/MAWS.app/Contents/MacOS/MAWS', entry: '/Applications/MAWS.app/Contents/Resources/app.asar/out/main/mawsd.js', electron: true };
const CHECKOUT = { runtime: '/Users/u/src/MAWS/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron', entry: '/Users/u/src/MAWS/out/main/mawsd.js', electron: true };
const LABEL = 'dev.maws.mawsd';
const plistPath = () => join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`);
const defaultProfile = () => join(home, 'Library', 'Application Support', 'MAWS');
const scratchProfile = () => join(home, 'scratch', 'ud');

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'maws-m7-'));
  managers = new FakeManagers();
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const logs: string[] = [];
beforeEach(() => (logs.length = 0));
// The process's exit, which never returns: a test sees it as this error, its code recorded.
class Exited extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}
const exits: number[] = [];
beforeEach(() => (exits.length = 0));
const deps = (over: Partial<LaunchDeps> = {}): LaunchDeps => ({
  platform: 'darwin',
  run: managers.run,
  home,
  env: {},
  uid: 501,
  user: 'u',
  sleep: async () => {},
  awaitDaemon: async () => {}, // the unit's mawsd up at once, unless a test says otherwise
  log: (line) => void logs.push(line),
  exit: (code, line) => {
    logs.push(line);
    exits.push(code);
    throw new Exited(code);
  },
  ...over,
});
const settle = async (launch: LaunchOutcome | Promise<LaunchOutcome>) => await launch;
const unit: LaunchOutcome = { ok: true, launch: { daemon: 'unit' } };
const privateDaemon: LaunchOutcome = { ok: true, launch: { daemon: 'private' } };
const failure = (kind: string, why: string | RegExp): LaunchOutcome => ({ ok: false, unavailable: { kind: kind as never, why: typeof why === 'string' ? why : (expect.stringMatching(why) as never) } });
// a lock as takeLock writes it, naming `pid` with its start time
const writeLock = (path: string, pid: number, procStart: string) => writeFileSync(path, JSON.stringify({ pid, procStart, protocol: 3, buildId: 'b', socketPath: `${path}.sock`, startedAt: new Date().toISOString() }));
const launchMain = (packaged: boolean, over: Partial<LaunchDeps> = {}) => settle(resolveLaunch({ env: {}, packaged, profileDir: defaultProfile(), program: packaged ? PACKAGED : CHECKOUT }, deps(over)));

// The facts the installer knows of: the default profile's LaunchAgent written by a packaged app, loaded in launchd.
async function installUnit(): Promise<void> {
  expect(await launchMain(true)).toEqual(unit);
  expect(managers.loaded.has(LABEL)).toBe(true);
  managers.calls.length = 0;
  logs.length = 0;
}

// §A: the profile, the build and the main profile's unit decide; nothing else does (no setting, no environment)
describe('the launch table', () => {
  it('a profile that is not the main one answers private at once, reading no unit, packaged or not, whatever MAWS_HOST_MODE says', () => {
    for (const packaged of [false, true])
      for (const env of [{}, { MAWS_HOST_MODE: 'detached' }, { MAWS_HOST_MODE: 'utility' }, { MAWS_E2E: '1' }, { MAWS_HARNESS: '1' }]) {
        const launch = resolveLaunch({ env, packaged, profileDir: scratchProfile(), program: packaged ? PACKAGED : CHECKOUT }, deps({ env }));
        expect(launch, 'synchronous: nothing is started here').toEqual(privateDaemon);
      }
    expect(managers.calls, 'not even a read of launchd for another profile').toEqual([]);
  });

  it('packaged, main profile, no unit yet: installed for this bundle, started, welcomed: unit', async () => {
    expect(await launchMain(true)).toEqual(unit);
    expect(managers.changes()).toEqual([`launchctl bootstrap gui/501 ${plistPath()}`, `launchctl kickstart gui/501/${LABEL}`]);
  });

  it('packaged, main profile, a unit running another bundle: repaired to run this one, loaded again, started', async () => {
    await installUnit();
    const moved = { runtime: '/Applications/MAWS 2.app/Contents/MacOS/MAWS', entry: '/Applications/MAWS 2.app/Contents/Resources/app.asar/out/main/mawsd.js', electron: true };
    expect(unitRunsThisApp({ profileDir: defaultProfile(), program: moved }, deps())).toBe(false);
    expect(await settle(resolveLaunch({ env: {}, packaged: true, profileDir: defaultProfile(), program: moved }, deps()))).toEqual(unit);
    expect(managers.changes()).toEqual([`launchctl bootout gui/501/${LABEL}`, `launchctl bootstrap gui/501 ${plistPath()}`, `launchctl kickstart gui/501/${LABEL}`]);
    expect(readFileSync(plistPath(), 'utf8')).toContain('/Applications/MAWS 2.app/Contents/Resources/app.asar/out/main/mawsd.js');
    expect(unitRunsThisApp({ profileDir: defaultProfile(), program: moved }, deps())).toBe(true);
  });

  it('unpackaged, main profile, a unit installed and loaded: started and welcomed: unit, the unit never written', async () => {
    await installUnit();
    expect(await launchMain(false)).toEqual(unit);
    expect(managers.changes()).toEqual([`launchctl kickstart gui/501/${LABEL}`]);
  });

  it('unpackaged, main profile, a unit installed and loaded that does not welcome: not-started, with the wait’s answer', async () => {
    await installUnit();
    const silent = async () => Promise.reject(new Error('no mawsd welcomed a hello on machine.sock within 10 s of the unit’s start (last: nothing answered)'));
    expect(await launchMain(false, { awaitDaemon: silent })).toEqual(failure('not-started', 'no mawsd welcomed a hello on machine.sock within 10 s of the unit’s start (last: nothing answered)'));
  });

  it('unpackaged, main profile, a unit installed but not loaded: not-loaded, nothing asked of launchd but its state', async () => {
    await installUnit();
    managers.loaded.clear(); // turned off in Login Items: the file stays, launchd has no job
    expect(await launchMain(false)).toEqual(failure('not-loaded', UNAVAILABLE_WHY.notLoaded));
    expect(managers.changes()).toEqual([]);
  });

  it('unpackaged, main profile, no unit installed: no-unit, the unit never written', async () => {
    expect(await launchMain(false)).toEqual(failure('no-unit', UNAVAILABLE_WHY.noUnit));
    expect(managers.changes()).toEqual([]);
    expect(existsSync(plistPath())).toBe(false);
  });
});

// §A, "A start that does not end in a welcome, on a packaged build": the rule holds whichever step macOS refuses
describe('a packaged start that does not end in a welcome', () => {
  const paths = () => daemonPaths(defaultProfile());
  const files = () => {
    mkdirSync(paths().dir, { recursive: true });
    return { log: join(paths().dir, 'mawsd.log'), lock: join(paths().dir, 'mawsd.lock') };
  };
  const silent = (during: () => void = () => {}) => async () => {
    during();
    throw new Error('no mawsd welcomed a hello on machine.sock within 10 s of the unit’s start (last: its socket is left from a daemon that has exited)');
  };

  it('(i) a bootstrap that answers non-zero: install-refused, with launchctl’s words', async () => {
    managers.script('launchctl bootstrap', { status: 119, stderr: 'Bootstrap failed: 119: Service is disabled' });
    expect(await launchMain(true)).toEqual(failure('install-refused', /^launchctl bootstrap gui\/501 .* failed.*119: Service is disabled$/));
    expect(existsSync(plistPath()), 'the failed first install leaves no file behind (M6)').toBe(false);
    expect(managers.changes().some((call) => call.startsWith('launchctl kickstart')), 'no start is asked').toBe(false);
  });

  it('(iii) a start that reported success, both files unchanged and no live lock holder: install-refused, macOS loaded mawsd but did not run it', async () => {
    await installUnit();
    const { log, lock } = files();
    writeFileSync(log, 'an earlier launch\n'); // there, unchanged; mawsd.out missing throughout
    writeLock(lock, 2 ** 22 + 12_345, 'gone'); // a lock left by a process that is gone
    expect(await launchMain(true, { awaitDaemon: silent() })).toEqual(failure('install-refused', 'macOS loaded mawsd but did not run it'));
  });

  it('(iv) no welcome and mawsd.log written since the attempt began: not-started, with the wait’s last answer', async () => {
    await installUnit();
    const { log } = files();
    writeFileSync(log, 'an earlier launch\n');
    expect(await launchMain(true, { awaitDaemon: silent(() => appendFileSync(log, 'starting\n')) })).toEqual(failure('not-started', /^no mawsd welcomed a hello on machine\.sock within 10 s .*\(last: its socket is left from a daemon that has exited\)$/));
  });

  it('(iv) no welcome, the files unchanged, and a live process holding mawsd.lock (a mawsd already running, silent): not-started', async () => {
    await installUnit();
    const { lock } = files();
    writeLock(lock, process.pid, procStartOf(process.pid) ?? '');
    expect(await launchMain(true, { awaitDaemon: silent() })).toEqual(failure('not-started', /^no mawsd welcomed/));
  });

  // Fix wave 5 (the architect's panel, scalpel-1#2): a lock is held by its process only when the pid is alive and, where
  // the lock recorded its start, the pid's start is that one; a pid reused by another process after an unclean exit or a
  // reboot holds nothing (isSameProcess, src/engine-host/supervisor-files.ts)
  it('(iii) no welcome, the files unchanged, and a stale mawsd.lock whose pid another process now holds: install-refused', async () => {
    await installUnit();
    const { lock } = files();
    writeLock(lock, process.pid, 'Mon Jan  1 00:00:00 2001'); // alive, but not the process the lock recorded
    expect(await launchMain(true, { awaitDaemon: silent() })).toEqual(failure('install-refused', UNAVAILABLE_WHY.loadedNotRun));
  });
});

// Fix wave 1 (the task review; the architect's rule: nothing between the launch's start and the repair window's first
// paint throws or rejects past it): a unit whose state cannot be read, through the production reader over a real
// filesystem fault (a directory where the LaunchAgent's plist goes) and a fake runner, is the repair window's state,
// install-refused with the error's own words, on either build, never an exception
describe('a unit whose state cannot be read', () => {
  it.each([false, true])('packaged %s: a directory at the plist’s path is install-refused with the read’s words, never a throw', async (packaged) => {
    mkdirSync(plistPath(), { recursive: true });
    let outcome: LaunchOutcome | undefined;
    expect(() => void (outcome = resolveLaunch({ env: {}, packaged, profileDir: defaultProfile(), program: packaged ? PACKAGED : CHECKOUT }, deps()) as LaunchOutcome)).not.toThrow();
    expect(await outcome).toEqual(failure('install-refused', /EISDIR/));
    expect((await outcome as Extract<LaunchOutcome, { ok: false }>).unavailable.why).not.toContain('\n');
  });
});

// P5 O2 landing (O3's planner, P9): a test launch with no MAWS_USER_DATA lands on the default profile, where the owner's
// mawsd may be up. Planned like any launch, a packaged one would install or repair and start the owner's unit. It
// exits first, with one line.
describe('a test or harness launch on the default profile', () => {
  it('exits non-zero before touching the owner’s unit or daemon, packaged', async () => {
    await installUnit(); // the owner's LaunchAgent, loaded
    const reached: string[] = [];
    const env = { MAWS_E2E: '1' };
    const launch = () => resolveLaunch({ env, packaged: true, profileDir: defaultProfile(), program: PACKAGED }, deps({ env, awaitDaemon: async () => void reached.push('awaitDaemon') }));
    expect(launch).toThrow(Exited);
    expect(exits).toEqual([1]);
    expect(reached, 'the owner’s daemon is never awaited').toEqual([]);
    expect(managers.changes(), 'the owner’s unit is never installed or started').toEqual([]);
  });
});

describe('the unit’s mawsd, up', () => {
  it('asks machine.sock again until the bound, each hello within what is left of it, and stops at once at a refusal', async () => {
    const paths = daemonPaths(defaultProfile());
    let now = 0;
    const hellos: number[] = [];
    const clock = { now: () => now, sleep: async (ms: number) => void (now += ms) };
    const down: AwaitDaemonDeps['reach'] = async (_paths, options) => (hellos.push(options.helloTimeoutMs!), (now += Math.min(20, options.helloTimeoutMs!)), { ok: false, state: 'down', why: 'its socket is left from a daemon that has exited' });
    await expect(awaitDaemonWelcome(paths, { reach: down, ...clock })).rejects.toThrow(`no mawsd welcomed a hello on machine.sock within ${UNIT_READY_MS / 1000} s of the unit's start (last: its socket is left from a daemon that has exited)`);
    expect(now, 'the bound, and no longer').toBe(UNIT_READY_MS);
    expect(hellos[0]).toBe(HELLO_TIMEOUT_MS);
    expect(hellos.at(-1), 'the last hello waits only what is left').toBeLessThan(HELLO_TIMEOUT_MS);
    const refusing: AwaitDaemonDeps['reach'] = async () => ({ ok: false, state: 'incompatible', why: 'mawsd refused the hello (protocol)' });
    now = 0;
    await expect(awaitDaemonWelcome(paths, { reach: refusing, ...clock })).rejects.toThrow('mawsd refused the hello (protocol)');
    expect(now, 'no second hello').toBe(0);
  });

  // M7 re-review I1: `mawsd` up is its authenticated welcome on machine.sock, never its lock. The real client reaches the
  // default profile's sockets here, within a short bound.
  describe('through the real client', () => {
    const BOUND_MS = 600;
    const cleanups: (() => unknown)[] = [];
    afterEach(async () => {
      for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    });
    const awaitDaemon = (p: Parameters<NonNullable<LaunchDeps['awaitDaemon']>>[0]) => awaitDaemonWelcome(p, { reach: reachMachine, now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) }, BOUND_MS);
    const launchUnit = async () => settle(resolveLaunch({ env: {}, packaged: false, profileDir: defaultProfile(), program: CHECKOUT }, deps({ awaitDaemon })));
    // the default profile's daemon files as a `mawsd` past its lock and its token leaves them, private
    const daemonFiles = () => {
      const paths = daemonPaths(defaultProfile());
      mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
      mkdirSync(paths.socketDir, { recursive: true, mode: 0o700 });
      cleanups.push(() => rmSync(paths.socketDir, { recursive: true, force: true })); // under the OS temp directory when the profile's path is long
      return { paths, token: writeToken(join(paths.dir, 'mawsd.token')) };
    };
    const listenAt = async (server: Server, path: string) => {
      await new Promise<void>((resolve, reject) => server.once('error', reject).listen(path, () => resolve()));
      chmodSync(path, 0o600);
      cleanups.push(() => new Promise((resolve) => server.close(resolve)));
    };

    it('a welcome on machine.sock runs the launch on the unit, the probe closed with no request', async () => {
      await installUnit();
      const { paths, token } = daemonFiles();
      const asked: string[] = [];
      const connections: boolean[] = [];
      const server = createServer();
      serveSocketClients(server, {
        many: { runtimeFor: () => createHostRuntime((on) => on('daemon.status', async () => void asked.push('daemon.status') as never)) },
        badToken: 'close',
        identity: () => ({ protocol: SOCKET_PROTOCOL, minor: WIRE_MINOR, buildId: 'mawsd-build', capabilities: [], wire: 'wire', pid: process.pid, startedAt: new Date().toISOString() }),
        counts: () => ({ liveSessions: 0, rows: 0 }),
        token: () => token,
        onExit: () => {},
        onClient: (connected) => void connections.push(connected),
        log: () => {},
      });
      await listenAt(server, paths.sockets.machine);
      expect(await launchUnit()).toEqual(unit);
      await vi.waitFor(() => expect(connections, 'welcomed, then closed').toEqual([true, false]), { timeout: 2_000, interval: 10 });
      expect(asked, 'daemon.status would wake the engine host').toEqual([]);
    });
  });
});

describe('main’s hosts', () => {
  const paths = daemonPaths('/tmp/p/ud', '/tmp');
  const modules = { engineHost: '/app/out/engine-host/index.js', ptyHost: '/app/out/pty-host/index.js', mawsd: '/app/out/main/mawsd.js' };
  const start = daemonStart('private', { paths, modules, execPath: '/app/Electron', electron: true, env: {}, packaged: false, unitStart: () => {} });

  it('give the machine host the spine’s command budgets, and the engine and pty hosts none (the panel’s sweep#3)', () => {
    const budgets = { 'session.takeOver': 40_000 };
    const specs = daemonHostSpecs(paths, start, modules, {}, budgets);
    expect(specs.machine!.requestBudgetsMs).toEqual(budgets);
    expect(specs['engine-host']!.requestBudgetsMs).toBeUndefined();
    expect(specs['pty-host']!.requestBudgetsMs).toBeUndefined();
  });

  // P5 O16 M3c fix wave 2 (D63; concern 1): the engine host's transport alone holds its start budget while `mawsd`
  // reports its engine host draining (engine-handover.ts), so the relay's held hello stops nothing and fails nothing
  it('give the engine host’s transport alone the handover wait', () => {
    const handingOverAt = () => Date.now();
    const specs = daemonHostSpecs(paths, start, modules, {}, undefined, handingOverAt);
    expect(specs['engine-host']!.detached!.handingOverAt).toBe(handingOverAt);
    expect(specs['pty-host']!.detached!.handingOverAt).toBeUndefined();
    expect(specs.machine!.detached!.handingOverAt).toBeUndefined();
  });
});

describe('the build check', () => {
  const THIS = 'mawsd00000000001';
  function scene(answers: { status: ReturnType<typeof daemonStatus>; busy?: boolean }, unitRunsThisApp = true) {
    const listeners = new Map<string, ((state: HostState) => void)[]>();
    const calls: string[] = [];
    const changes: unknown[] = [];
    const hosts = {
      onState: (owner: string, listener: (state: HostState) => void) => {
        listeners.set(owner, [...(listeners.get(owner) ?? []), listener]);
        return () => {};
      },
      dispatch: vi.fn(async (owner: string, name: string) => {
        calls.push(`${owner} ${name}`);
        if (name === 'daemon.status' && answers.busy) return { ok: false as const, error: { code: 'timeout' as const, message: 'machine did not answer' } };
        return name === 'daemon.status' ? { ok: true as const, value: answers.status } : { ok: true as const, value: undefined };
      }),
      expectExit: vi.fn((owner: string) => (calls.push(`expectExit ${owner}`), true)),
    };
    const watch = watchDaemon({ hosts: hosts as never, buildId: THIS, unitRunsThisApp: () => unitRunsThisApp, onChange: (s) => void changes.push(s), log: (l) => void logs.push(l) });
    const ready = async (owner: string, state: HostState['state'] = 'ready') => {
      for (const listener of listeners.get(owner) ?? []) listener({ state, pid: 1, restarts: 0, revision: 1 });
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    return { watch, calls, changes, ready };
  }

  it('asks a private daemon of another build to restart, once for the launch', async () => {
    const answers = { status: daemonStatus({ build: { ...daemonStatus().build, buildId: 'older00000000000' } }) };
    const { calls, ready } = scene(answers);
    await ready('machine');
    expect(calls).toEqual(['machine daemon.status', 'expectExit machine', 'machine daemon.restart']);
    await ready('machine'); // the restarted daemon, still the old build (a slow restart): not asked again
    expect(calls.filter((c) => c.endsWith('daemon.restart'))).toHaveLength(1);
  });

  it('reads the status again of a daemon too busy to answer, so its build is still checked', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const answers = { status: daemonStatus({ build: { ...daemonStatus().build, buildId: 'older00000000000' } }), busy: true };
      const { calls, ready } = scene(answers);
      void ready('machine');
      await vi.advanceTimersByTimeAsync(1);
      expect(calls).toEqual(['machine daemon.status']);
      answers.busy = false;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(calls).toEqual(['machine daemon.status', 'machine daemon.status', 'expectExit machine', 'machine daemon.restart']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks a unit daemon of another build to restart when its unit runs this bundle', async () => {
    const { calls, ready } = scene({ status: daemonStatus({ kind: 'unit', build: { ...daemonStatus().build, buildId: 'older00000000000' } }) }, true);
    await ready('machine');
    expect(calls).toContain('machine daemon.restart');
  });

  it('never asks a unit running another bundle', async () => {
    const { calls, ready } = scene({ status: daemonStatus({ kind: 'unit', build: { ...daemonStatus().build, buildId: 'older00000000000' } }) }, false);
    await ready('machine');
    expect(calls).toEqual(['machine daemon.status']);
  });

  it('asks nothing of a daemon of this build', async () => {
    const { calls, ready } = scene({ status: daemonStatus({ build: { ...daemonStatus().build, buildId: THIS } }) });
    await ready('machine');
    expect(calls).toEqual(['machine daemon.status']);
  });

  it('reads the status at each ready of the machine host and of the engine host, and at no other transition', async () => {
    const status = daemonStatus({ build: { ...daemonStatus().build, buildId: THIS } });
    const { watch, calls, changes, ready } = scene({ status });
    expect(watch.status()).toBeNull();
    await ready('engine-host', 'restarting');
    await ready('engine-host', 'crashed');
    expect(calls).toEqual([]);
    await ready('machine');
    await ready('engine-host');
    expect(calls).toEqual(['machine daemon.status', 'machine daemon.status']);
    expect(changes).toEqual([status, status]);
    expect(watch.status()).toEqual(status);
  });
});

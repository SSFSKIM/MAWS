// `mawsd` (P5 O2 M5; docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M5's Proves): the daemon in this process over a
// temp profile, its upstream hosts stood in for by the real socket layer and runtime on real Unix sockets, spawned
// through a fake spawn (test/support/mawsd-scene.ts). Its start and files, the handshake's reflection, raw forwarding,
// the interceptions, the ready line and the recycle, the departure's drain, and the document channels.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { createConnection } from 'node:net';
import { ENGINE_ROUTE_MACHINE_CAPABILITY, PEER_CAPABILITIES, SOCKET_PROTOCOL } from '@shared/host/socket-protocol';
import * as z from 'zod';
import { RELAY_URL } from '../engine-host/relay-url'; // P5 O7 M9
import { WIRE_MINOR } from '@shared/ipc/wire';
import { INTEREST_ATTENDED_MINOR, INTEREST_SHOWN_MINOR } from '@shared/ipc/schema/host'; // perf-under-load M12, M14
import type { AppSessionId } from '@shared/graph/ids';
import { readOrMintMachineRef } from '@shared/machine/identity-file';
import { buildIdOf, procStartOf } from '../engine-host/supervisor-files';
import type { FakeSupervisor } from '../../test/support/fake-supervisor';
import { takeSpineLock } from '../services/settings/spine-lock';
import type { SpineEntry } from './spine-seam';
import type { SpineDeps } from '../services/spine-root';
import type { DaemonServices, EndpointModule } from './endpoint-seam';
import type { MachineIdentity } from '@shared/ipc/schema/machine';
import { machineKey } from '@shared/machine/org-key';
import { machineProjectId } from '@shared/machine/project-ids';
import { engineHostIdleReleaseOff, lockStartedAt, SPINE_REEXECUTE_DEFAULT } from './daemon';
import { MawsdScene, RawApp, sleep, until, type StandIn } from '../../test/support/mawsd-scene';
import { GROWTH_BYTES } from '@shared/host/idle-collect';
import { fetchOverSocket } from '../services/artifacts/scheme/http'; // P5 O5 M2
import { DaemonStatusSchema } from '@shared/ipc/schema/daemon';
import { mainDefines } from '../../test/support/build-defines'; // board ticket 934

let scene: MawsdScene;

beforeEach(() => {
  scene = new MawsdScene();
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(async () => {
  await scene.dispose();
  vi.restoreAllMocks();
});

const mode = (path: string) => statSync(path).mode & 0o777;
const ACTOR = { kind: 'session' as const, appSessionId: 'app-1' as AppSessionId };
const ARTIFACT = '6f1c1d2e-3b4a-4c5d-8e9f-0a1b2c3d4e5f';

describe('the idle collection (P5 Decision Log 124)', () => {
  it('collects once it serves with no client, and not while a client is on a socket', async () => {
    await scene.start();
    await until(() => scene.collect.mock.calls.length === 1, 5_000, 'the start’s collection');
    expect(scene.logs.some((line) => /^idle: collected in \d+ ms, heap /.test(line))).toBe(true);
    const app = await scene.app('machine');
    await app.request('daemon.status');
    await sleep(20);
    expect(scene.collect).toHaveBeenCalledOnce();
  });

  it('collects once a quiet period passes with a client still connected, and not again with no activity after it (P5 Decision Log 273)', async () => {
    let grown = 0; // each reading grown, so the guard never decides
    await scene.start({ idleQuiet: { quietMs: 150, heap: () => ({ used: (grown += 2) * GROWTH_BYTES, physical: grown * GROWTH_BYTES }) } });
    await until(() => scene.collect.mock.calls.length === 1, 5_000, 'the start’s collection');
    const app = await scene.app('machine');
    await app.request('daemon.status');
    await until(() => scene.collect.mock.calls.length === 2, 5_000, 'the quiet period’s collection');
    expect(scene.logs.filter((line) => /^idle: collected in \d+ ms, heap .*, after \d+ s with no activity$/.test(line))).toHaveLength(1);
    await sleep(600); // four periods' worth with the client connected and silent
    expect(scene.collect).toHaveBeenCalledTimes(2);
    await app.request('daemon.status'); // activity arms the next period
    await until(() => scene.collect.mock.calls.length === 3, 5_000, 'the next quiet period’s collection');
  });

  it('collects under a remote viewer’s standing hold, never under an operation’s (P5 Decision Log 273)', async () => {
    let services: DaemonServices | null = null;
    const endpoint: EndpointModule = { start: async (started) => void (services = started), stop: async () => {}, status: () => null, enrollment: () => null, cli: async () => ({ code: 0, out: '' }) };
    let grown = 0;
    await scene.start({ endpoint, idleQuiet: { quietMs: 150, heap: () => ({ used: (grown += 2) * GROWTH_BYTES, physical: grown * GROWTH_BYTES }) } });
    await until(() => scene.collect.mock.calls.length === 1, 5_000, 'the start’s collection');
    await scene.app('machine'); // a client connected: the idle entry never comes
    const channel = services!.hold('channel', true); // an idle remote channel, open for good
    await until(() => scene.collect.mock.calls.length === 2, 5_000, 'the quiet period’s collection under the channel');
    const op = services!.hold('op'); // an operation begins: activity, and no collection while it runs
    await sleep(600);
    expect(scene.collect).toHaveBeenCalledTimes(2);
    op();
    await until(() => scene.collect.mock.calls.length === 3, 5_000, 'the quiet period after the operation');
    channel();
  });

  it('says which holds held a quiet period off, and which sources of activity kept every period from running out (log-only)', async () => {
    let services: DaemonServices | null = null;
    const endpoint: EndpointModule = { start: async (started) => void (services = started), stop: async () => {}, status: () => null, enrollment: () => null, cli: async () => ({ code: 0, out: '' }) };
    let grown = 0;
    await scene.start({ endpoint, idleQuiet: { quietMs: 150, heap: () => ({ used: (grown += 2) * GROWTH_BYTES, physical: grown * GROWTH_BYTES }), diagnose: { afterMs: 400, everyMs: 0 } } });
    await until(() => scene.collect.mock.calls.length === 1, 5_000, 'the start’s collection');
    const app = await scene.app('machine');
    const channel = services!.hold('channel', true);
    const op = services!.hold('op');
    const held = "idle: a quiet period's collection held off: not settled (clients 1; holds: channel (standing), op)";
    await until(() => scene.logs.includes(held), 5_000, 'the held-off line naming the holds');
    op();
    let busy = true;
    const requests = (async () => {
      while (busy) {
        await app.request('daemon.status');
        await app.request('not.a.command\nidle: collected' as never); // a client's own name is never a label
        await sleep(30);
      }
    })();
    await until(() => scene.logs.some((line) => line.startsWith('idle: no collection in ')), 5_000, 'the line on activity that never let a period run out');
    busy = false;
    await requests;
    const said = scene.logs.find((line) => line.startsWith('idle: no collection in '))!;
    expect(said).toMatch(/^idle: no collection in \d+ min; activity since: (.*, )?machine\.sock daemon\.status \d+/);
    expect(said).toContain('machine.sock unknown');
    expect(said).not.toContain('not.a.command');
    channel();
  });

  it('collects over no loaded spine’s work in flight, and the work’s settling arms the next quiet period (P5 Decision Log 273)', async () => {
    const root = { busy: false, settle: () => {} };
    const load = async (): Promise<SpineEntry> => ({
      takeSpineLock,
      openSpineData: async (_profile, { lock }) => ({ lock: lock!, refused: lock!.refused, machineSettings: null as never, paths: { client: '', machine: '' } }),
      startSpine: (started) => {
        started.bus.register('session.launchMode', () => ({ mode: 'index' }));
        return { view: { engineStatuses: () => [], on: () => () => {} } as never, settled: () => (root.busy ? new Promise<void>((resolve) => (root.settle = resolve)) : Promise.resolve()), busy: () => root.busy, stop: () => {} };
      },
    });
    let grown = 0;
    await scene.start({ claimSpine: true, permanentClient: true, spine: { load }, idleQuiet: { quietMs: 150, heap: () => ({ used: (grown += 2) * GROWTH_BYTES, physical: grown * GROWTH_BYTES }) } });
    await until(() => scene.collect.mock.calls.length === 1, 5_000, 'the start’s collection');
    const app = await scene.app('machine');
    root.busy = true; // the command loads the spine, whose sweep then runs on
    await app.request('session.launchMode');
    await sleep(600);
    expect(scene.collect).toHaveBeenCalledOnce();
    root.busy = false;
    root.settle();
    await until(() => scene.collect.mock.calls.length === 2, 5_000, 'the quiet period after the spine settled');
  });

  it('collects nothing once its exit began, a collection already queued included', async () => {
    const daemon = await scene.start(); // its start's entry is queued behind this turn
    await daemon.stop('test');
    await sleep(20);
    expect(scene.collect).not.toHaveBeenCalled();
  });
});

describe('the start', () => {
  it('serves three private sockets with both hosts parked and nothing spawned; its directory, token and endpoint directory private', async () => {
    const daemon = await scene.start();
    expect(scene.spawn).not.toHaveBeenCalled();
    expect(daemon.hosts.parked('engine-host')).toBe(true);
    expect(daemon.hosts.parked('pty-host')).toBe(true);
    expect(mode(scene.paths.dir)).toBe(0o700);
    expect(mode(join(scene.paths.dir, 'mawsd.token'))).toBe(0o600);
    expect(mode(scene.paths.endpoint)).toBe(0o700);
    for (const path of Object.values(scene.paths.sockets)) expect(mode(path)).toBe(0o600);
    expect(readdirSync(scene.paths.endpoint)).toEqual([]); // mawsd never writes inside it
    expect(scene.logs.some((line) => line.includes('serving; engine host parked, pty host parked'))).toBe(true);
  });

  it('corrects a wider endpoint directory to 0700, and refuses one that is a symlink (exit 1)', async () => {
    mkdirSync(scene.paths.endpoint, { recursive: true, mode: 0o700 });
    chmodSync(scene.paths.dir, 0o700);
    chmodSync(scene.paths.endpoint, 0o755);
    const daemon = await scene.start();
    expect(mode(scene.paths.endpoint)).toBe(0o700);
    await daemon.stop('test');
    scene.daemons.length = 0;
    rmSync(scene.paths.endpoint, { recursive: true });
    symlinkSync(scene.root, scene.paths.endpoint);
    scene.exits.length = 0;
    await expect(scene.start()).rejects.toThrow('did not start');
    expect(scene.exits).toEqual([1]);
    expect(scene.logs.some((line) => line.includes(scene.paths.endpoint) && line.includes('is a symlink'))).toBe(true);
    expect(existsSync(join(scene.paths.dir, 'mawsd.lock'))).toBe(false); // released
  });

  it('refuses a directory that is a symlink before writing anything, on its refusal channel (exit 1)', async () => {
    const real = join(scene.root, 'elsewhere');
    mkdirSync(real, { mode: 0o700 });
    symlinkSync(real, scene.paths.dir);
    await expect(scene.start()).rejects.toThrow('did not start');
    expect(scene.exits).toEqual([1]);
    expect(scene.logs).toEqual([expect.stringMatching(new RegExp(`^refused: mawsd cannot start in ${scene.paths.dir}: .*${scene.paths.dir}.*is a symlink`))]);
    expect(readdirSync(real)).toEqual([]);
  });

  it('a held lock: a private daemon exits 3, a unit one 0, and the holder keeps serving', async () => {
    await scene.start();
    await expect(scene.start({ kind: 'private' })).rejects.toThrow('did not start');
    await expect(scene.start({ kind: 'unit' })).rejects.toThrow('did not start');
    expect(scene.exits).toEqual([3, 0]);
    const app = await scene.app();
    expect(app.welcomed()).toBe(true);
  });

  it('the machine ref: minted at <profile>/machine.json when absent and kept across restarts; one the app minted is read', async () => {
    const first = await scene.start();
    const file = join(scene.root, 'machine.json');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ version: 1, ref: first.ref });
    expect(first.ref).toMatch(/^[A-Za-z0-9_-]{22}$/);
    await first.stop('test');
    const second = await scene.start();
    expect(second.ref).toBe(first.ref);
    expect(scene.logs.filter((line) => line === `machine ${first.ref}`)).toHaveLength(2);
    await second.stop('test');
    const other = new MawsdScene();
    try {
      const minted = readOrMintMachineRef(other.root); // the app minted it first
      await expect(other.start()).resolves.toMatchObject({ ref: minted });
    } finally {
      await other.dispose();
    }
  });

  it('a malformed machine.json stops it (exit 1, the log naming the path), and nothing rewrites the file', async () => {
    const file = join(scene.root, 'machine.json');
    writeFileSync(file, '{"version":1,"ref":"no spaces allowed"}', { mode: 0o600 });
    await expect(scene.start()).rejects.toThrow('did not start');
    expect(scene.exits).toEqual([1]);
    expect(scene.logs.some((line) => line.startsWith('fatal:') && line.includes(file))).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe('{"version":1,"ref":"no spaces allowed"}');
    expect(existsSync(join(scene.paths.dir, 'mawsd.lock'))).toBe(false);
  });

  it('on darwin, excludes <profile>/mawsd from Time Machine unless tmutil says it is excluded', async () => {
    const first = await scene.start({ platform: 'darwin' });
    expect(scene.commands).toEqual([
      ['/usr/bin/tmutil', 'isexcluded', scene.paths.dir],
      ['/usr/bin/tmutil', 'addexclusion', scene.paths.dir],
    ]);
    await first.stop('test');
    scene.commands.length = 0;
    await scene.start({
      platform: 'darwin',
      runCommand: (command, args) => {
        scene.commands.push([command, ...args]);
        return { status: 0, stdout: `[Excluded]    ${scene.paths.dir}\n` };
      },
    });
    expect(scene.commands).toEqual([['/usr/bin/tmutil', 'isexcluded', scene.paths.dir]]);
  });

  it('a failing tmutil is logged, not fatal; linux runs none', async () => {
    await scene.start({ platform: 'darwin', runCommand: () => ({ status: 1, stdout: '' }) });
    expect(scene.logs.some((line) => line.includes('could not exclude') && line.includes('tmutil exited 1'))).toBe(true);
    const other = new MawsdScene();
    try {
      await other.start();
      expect(other.commands).toEqual([]);
    } finally {
      await other.dispose();
    }
  });
});

describe('the upstreams and machine.sock', () => {
  it('spawns the pty host on demand with its own Node, --disable-sigusr1, its bundle --detached over its directory, as maws-pty-host', async () => {
    await scene.start();
    const app = await scene.app('pty-host');
    expect(app.welcomed()).toBe(true);
    expect(scene.spawn).toHaveBeenCalledOnce();
    const [command, args, options] = scene.spawn.mock.calls[0]!;
    expect(command).toBe('/opt/maws/node');
    expect(args).toEqual(['--disable-sigusr1', scene.ptyProfile.modulePath, '--detached', scene.paths.ptyHost]);
    expect(options).toMatchObject({ argv0: 'maws-pty-host', env: expect.objectContaining({ MAWS_USER_DATA: scene.root }) });
  });

  // MAWS #1048: decided from mawsd's runtime, which both hosts run: Electron's binary as Node takes --no-memory-pool
  // and the young generation's cap (--max-semi-space-size=8) before the script; a plain Node (Linux's pinned runtime, and this suite's) would refuse to start on it
  const hostArgs = async (electron: boolean) => {
    await scene.start({ electron });
    expect((await scene.app('engine-host')).welcomed()).toBe(true);
    expect((await scene.app('pty-host')).welcomed()).toBe(true);
    const of = (modulePath: string) => scene.spawn.mock.calls.find(([, args]) => (args as string[]).includes(modulePath))![1];
    return { engine: of(scene.profile.modulePath), pty: of(scene.ptyProfile.modulePath) };
  };

  it('spawns both hosts with --no-memory-pool and --max-semi-space-size=8 beside --disable-sigusr1 on Electron’s runtime', async () => {
    expect(await hostArgs(true)).toEqual({
      engine: ['--disable-sigusr1', '--no-memory-pool', '--max-semi-space-size=8', scene.profile.modulePath, '--detached', scene.profile.dir],
      pty: ['--disable-sigusr1', '--no-memory-pool', '--max-semi-space-size=8', scene.ptyProfile.modulePath, '--detached', scene.paths.ptyHost],
    });
  });

  it('spawns both hosts without either V8 option on a plain Node', async () => {
    expect(await hostArgs(false)).toEqual({
      engine: ['--disable-sigusr1', scene.profile.modulePath, '--detached', scene.profile.dir],
      pty: ['--disable-sigusr1', scene.ptyProfile.modulePath, '--detached', scene.paths.ptyHost],
    });
  });

  // P5 O17 M7 fix 4: the engine host reads from its own launch that mawsd spawned it (engine-host/spawner.ts)
  it('spawns the engine host naming itself in MAWS_ENGINE_HOST_SPAWNER; the pty host\'s spawn carries no such variable', async () => {
    await scene.start();
    expect((await scene.app('engine-host')).welcomed()).toBe(true);
    expect((await scene.app('pty-host')).welcomed()).toBe(true);
    const spawnOf = (modulePath: string) => scene.spawn.mock.calls.find(([, args]) => (args as string[]).includes(modulePath))!;
    expect(spawnOf(scene.profile.modulePath)[2]).toMatchObject({ argv0: 'maws-supervisor', env: expect.objectContaining({ MAWS_ENGINE_HOST_SPAWNER: 'mawsd', MAWS_USER_DATA: scene.root }) });
    expect(spawnOf(scene.ptyProfile.modulePath)[2].env).not.toHaveProperty('MAWS_ENGINE_HOST_SPAWNER');
  });

  // MAWS #974: a private daemon exits once its hosts park, and nothing then watches sminos's held listing, so its engine
  // host runs no idle release; under the e2e harness, whose daemons are all private, it stands in for the unit's
  it('tells the engine host of a private daemon to run no idle release; not under the e2e harness', async () => {
    await scene.start();
    await scene.app('engine-host');
    const spawnOf = () => scene.spawn.mock.calls.find(([, args]) => (args as string[]).includes(scene.profile.modulePath))!;
    expect(spawnOf()[2].env).toMatchObject({ MAWS_ENGINE_HOST_IDLE_RELEASE: 'off' });
  });

  it('a private daemon under the e2e harness leaves the engine host’s idle release on', async () => {
    await scene.start({ env: { MAWS_USER_DATA: scene.root, MAWS_E2E: '1' } });
    await scene.app('engine-host');
    const spawnOf = () => scene.spawn.mock.calls.find(([, args]) => (args as string[]).includes(scene.profile.modulePath))!;
    expect(spawnOf()[2].env).not.toHaveProperty('MAWS_ENGINE_HOST_IDLE_RELEASE');
  });

  // the e2e exception is a fact of the checkout's build: an installed app's daemon that inherited MAWS_E2E (a shell that
  // ran the harness, a stray export) serves a real private profile, and its engine host runs no idle release
  it('a packaged private daemon that inherited MAWS_E2E still runs its engine host with no idle release', () => {
    expect(engineHostIdleReleaseOff({ kind: 'private', env: { MAWS_E2E: '1' }, packaged: true })).toBe(true);
    expect(engineHostIdleReleaseOff({ kind: 'private', env: { MAWS_E2E: '1' }, packaged: false })).toBe(false);
    expect(engineHostIdleReleaseOff({ kind: 'private', env: {}, packaged: false })).toBe(true);
    expect(engineHostIdleReleaseOff({ kind: 'unit', env: {}, packaged: true })).toBe(false);
  });

  it('serves daemon.status to several clients at once, with its local-only fields; the read wakes the engine host and never the pty host', async () => {
    const daemon = await scene.start();
    const [a, b] = await Promise.all([scene.app('machine'), scene.app('machine')]);
    const [first, second] = await Promise.all([a.request('daemon.status'), b.request('daemon.status')]);
    expect(second).toMatchObject({ ok: true });
    expect(first).toMatchObject({
      ok: true,
      value: {
        pid: process.pid,
        kind: 'private',
        machine: daemon.ref,
        profile: scene.root,
        logPath: scene.paths.log,
        build: { version: '0.0.0-test', buildId: buildIdOf(scene.self), engineHostBuildId: buildIdOf(scene.profile.modulePath) },
        hosts: { 'engine-host': { state: 'ready', pid: scene.lastEngine().pid }, 'pty-host': { state: 'parked', pid: null } },
        clients: { engineHost: false, ptyHost: false, machine: 2 },
        endpoint: { present: false, detail: null },
      },
    });
    expect(scene.spawn).toHaveBeenCalledOnce();
  });

  // board ticket 934 (docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M1): the daemon's build is picked
  // field by field, so the identity a build carries beside its stamp (__MAWS_SOURCE__), or a field the stamp gains later,
  // never reaches the strict DaemonStatusSchema
  it('daemon.status built from a stamped build’s own defines parses under its strict schema and carries nothing of __MAWS_SOURCE__', async () => {
    const defines = await mainDefines();
    const source = defines.__MAWS_SOURCE__;
    expect(source).toMatchObject({ sha: expect.stringMatching(/^[0-9a-f]{40}$/) });
    const grown = { version: defines.__MAWS_VERSION__, ...defines.__MAWS_BUILD__, ...source }; // a stamp that gained the identity's fields
    await scene.start({ build: grown });
    const answer = await (await scene.app('machine')).request('daemon.status');
    expect(answer).toMatchObject({ ok: true });
    const value = (answer as { value: unknown }).value;
    expect(DaemonStatusSchema.safeParse(value).success).toBe(true);
    expect((value as { build: unknown }).build).toEqual({ version: defines.__MAWS_VERSION__, commit: defines.__MAWS_BUILD__.commit, builtAt: defines.__MAWS_BUILD__.builtAt, buildId: expect.any(String), engineHostBuildId: expect.any(String) });
    expect(JSON.stringify(value)).not.toContain(source!.sha);
  });

  // P5 O16 M2 (Interfaces §G): the engine host's session hosts, from its supervisor status; absent while it names none
  it('daemon.status carries the engine host\'s session host counts when its supervisor status names them', async () => {
    const holder = { hosts: 2, adopted: 1, failed: 0, gate: null, handover: 'none' };
    const status = { mode: 'detached', pid: 1, startedAt: 'T', buildId: 'b', protocol: 1, wire: 'w', liveSessions: 2, rows: 2, idleExitMs: null, idleExitAt: null, exitWhenIdle: false, socketPath: null, logPath: null, orphansKilled: 0, holder };
    scene.engineSpawn = { answers: { 'host.supervisorStatus': () => status } };
    await scene.start();
    const app = await scene.app('machine');
    expect(await app.request('daemon.status')).toMatchObject({ ok: true, value: { sessionHosts: { hosts: 2, adopted: 1, failed: 0 } } });
  });

  it('a wrong token on any socket is closed with nothing written', async () => {
    await scene.start();
    for (const socket of ['engine-host', 'pty-host', 'machine'] as const) {
      const app = await scene.app(socket, { token: 'not-the-token' });
      expect(app.first).toBeNull();
      expect(app.closed).toBe(true);
    }
    expect(scene.spawn).not.toHaveBeenCalled();
  });
});

describe('the handshake reflects the upstream', () => {
  // M5 review: an app that sends its hello and leaves while the host starts is never attached
  it('an app that leaves while its hello is held is never attached, so nothing counts it as a client', async () => {
    scene.engineSpawn = null; // the host comes up when the test says
    const daemon = await scene.start();
    const socket = createConnection(scene.paths.sockets['engine-host']);
    socket.on('error', () => {});
    await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
    socket.write(`${JSON.stringify({ t: 'hello', protocol: SOCKET_PROTOCOL, token: scene.token(), minor: WIRE_MINOR, build: 'raw-app', capabilities: [], appPid: process.pid })}\n`);
    await until(() => scene.spawn.mock.calls.length === 1, 3_000, 'the wake');
    socket.end(); // its FIN, while the hello is held
    await sleep(50);
    await scene.engine({ pid: (scene.spawn.mock.results[0]!.value as { pid: number }).pid });
    await until(() => daemon.hosts.snapshot('engine-host').state === 'ready', 3_000, 'the host');
    await sleep(100);
    expect((await daemon.status()).clients.engineHost).toBe(false);
    expect(scene.logs.some((line) => line.includes('engine-host.sock: client connected'))).toBe(false);
    expect(scene.logs.some((line) => line.includes('closed a connection whose peer left before its admission answered'))).toBe(true);
    socket.destroy();
  });

  it('a hello wakes the parked engine host and is welcomed with its pid, start, build and counts, its capabilities with mawsd’s', async () => {
    scene.engineSpawn = { counts: { liveSessions: 2, rows: 5 } };
    await scene.start();
    const app = await scene.app();
    expect(scene.spawn).toHaveBeenCalledOnce();
    const engine = scene.lastEngine();
    expect(app.first).toMatchObject({
      t: 'welcome',
      protocol: SOCKET_PROTOCOL,
      pid: engine.pid,
      build: buildIdOf(scene.profile.modulePath),
      startedAt: engine.supervisor.readLockFile().startedAt,
      liveSessions: 2,
      rows: 5,
    });
    expect(app.first!.capabilities).toContain('socket.ptyFrames');
    expect(app.first!.pid).not.toBe(process.pid);
  });

  // The merge of panel fix wave 1 (group D's concern): a relayed welcome's start names its process (the client keys its
  // completions and its handover mark by pid and start), so with no lock naming the pid it is that process's `ps` start,
  // the same at every welcome and another for a process that reuses the pid; now only when `ps` knows no such process
  it('a relayed welcome’s start is the lock’s when the lock names the host, else the host’s own start from ps', () => {
    const dir = join(scene.root, 'starts');
    mkdirSync(dir);
    const own = procStartOf(process.pid);
    expect(own).not.toBeNull();
    expect(lockStartedAt(dir, process.pid), 'no lock').toBe(own);
    const lock = { pid: process.pid + 1, procStart: '', protocol: SOCKET_PROTOCOL, buildId: 'b', socketPath: join(dir, 'host.sock'), startedAt: '2026-11-01T00:00:00.000Z' };
    writeFileSync(join(dir, 'host.lock'), JSON.stringify(lock));
    expect(lockStartedAt(dir, process.pid), 'a lock naming another pid').toBe(own);
    writeFileSync(join(dir, 'host.lock'), JSON.stringify({ ...lock, pid: process.pid }));
    expect(lockStartedAt(dir, process.pid), 'a lock naming it').toBe('2026-11-01T00:00:00.000Z');
    expect(lockStartedAt(join(scene.root, 'none'), 2 ** 22 - 3), 'no such process').toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('holds a hello while the host starts, and closes it unanswered when no welcome comes within the hold', async () => {
    scene.engineSpawn = { answer: 'silent' };
    await scene.start({ helloHoldMs: 300 });
    const started = Date.now();
    const app = await scene.app();
    expect(app.first).toBeNull();
    expect(app.closed).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(280);
    expect(scene.logs.some((line) => line.includes('closed a connection') && line.includes('no welcome within 0.3 s'))).toBe(true);
  });

  it('an incompatible host still running sessions: its refusal as received; exit now on it replaces the host, and the next hello is welcomed by the replacement', async () => {
    const old = await scene.engine({ protocol: 99, counts: { liveSessions: 3, rows: 3 } });
    await scene.start();
    const refused = await scene.app();
    expect(refused.first).toMatchObject({ t: 'refuse', reason: 'protocol', protocol: 99, liveSessions: 3 });
    refused.exit('now');
    await until(() => scene.engines.length === 2, 5_000, 'the replacement');
    expect(old.supervisor.exits).toEqual(['idle', 'now']); // mawsd's transport asked it to exit when idle as it waited (E10)
    const app = await scene.app();
    expect(app.first).toMatchObject({ t: 'welcome', pid: scene.lastEngine().pid });
  });

  it('end to end: main’s relayed transport reads the refusal, waits, and after Restart now is welcomed by the replacement within its start budget', async () => {
    await scene.engine({ protocol: 99, counts: { liveSessions: 3, rows: 3 } });
    await scene.start();
    const main = scene.appHosts();
    void main.start();
    await until(() => main.refusal('engine-host') !== null, 5_000, 'main to read the refusal');
    expect(main.refusal('engine-host')).toMatchObject({ reason: 'protocol', liveSessions: 3 });
    void main.restartSupervisor({ stopSessions: false }); // the banner's Restart now
    await until(() => main.snapshot('engine-host').state === 'ready', 6_000, 'main to be welcomed');
    expect(scene.engines).toHaveLength(2);
    expect(main.welcome('engine-host')?.pid).toBe(scene.lastEngine().pid);
  });
});

describe('requests and events pass raw', () => {
  it('an output and an event with keys no registry names reach the app as received', async () => {
    scene.engineSpawn = { answers: { 'probe.newer': (input) => ({ echoed: input, extra: { deep: [1, 2] } }) } };
    await scene.start();
    const app = await scene.app();
    const answer = await app.request('probe.newer', { unknownKey: true });
    expect(answer).toMatchObject({ ok: true, value: { echoed: { unknownKey: true }, extra: { deep: [1, 2] } } });
    app.ready();
    const engine = scene.lastEngine();
    await until(() => engine.emitRaw('probe.event', { newer: 'field', n: 1 }), 3_000, 'a ready link');
    await until(() => app.events().length === 1);
    expect(app.events()).toEqual([{ newer: 'field', n: 1 }]);
  });

  // Ticket 851 (the prestart panel, scalpel-4#1): a prestart's word names an uncommitted app and engine session. The
  // endpoint hears it (the daemon's own listeners); the app on the relay never does
  it('engine.prestart reaches the endpoint and not the app the relay serves', async () => {
    let services: DaemonServices | null = null;
    const endpoint: EndpointModule = { start: async (started) => void (services = started), stop: async () => {}, status: () => null, enrollment: () => null, cli: async () => ({ code: 0, out: '' }) };
    await scene.start({ endpoint });
    const heard: string[] = [];
    await until(() => services !== null, 3_000, 'the endpoint started');
    services!.onEvent((owner, message) => void (owner === 'engine-host' && heard.push(message.name)));
    const app = await scene.app();
    app.ready();
    const engine = scene.lastEngine();
    await until(() => engine.emitRaw('probe.event', { n: 1 }), 3_000, 'a ready link');
    expect(engine.emitRaw('engine.prestart', { appSessionId: 'app-1', engineSessionId: 'e0ad139c-18bc-45bd-9489-be8653145f80', state: 'hidden' })).toBe(true);
    expect(engine.emitRaw('probe.event', { n: 2 })).toBe(true);
    await until(() => app.events().length === 2);
    expect(app.events()).toEqual([{ n: 1 }, { n: 2 }]);
    expect(app.events('engine.prestart')).toEqual([]);
    expect(heard).toEqual(['probe.event', 'engine.prestart', 'probe.event']);
  });
});

describe('the interceptions', () => {
  // P5 O7 M9 (reviewer-high fix wave): an engine host that predates the machine route reads `engine.models` with its
  // strict input, which has no `route`: the daemon sends it the legacy key alone, the machine route's from its resolution
  describe('engine.models to a host that predates the machine route', () => {
    const OLDER = PEER_CAPABILITIES.engineHost.filter((name) => name !== ENGINE_ROUTE_MACHINE_CAPABILITY);
    const STRICT = z.strictObject({ refresh: z.boolean(), gateway: z.enum(['gateway', 'direct']).optional(), cwd: z.string().optional() });
    const CATALOGUE = { models: [{ value: 'claude/astra', displayName: 'Astra', description: '' }, { value: 'sonnet', displayName: 'Sonnet', description: '' }], source: 'cached', at: null };
    const OTHER = 'https://inference.example.invalid';

    it('strips `route`, sends the machine route as the legacy key its resolution reaches, and filters an uncertain one', async () => {
      const home = join(scene.root, 'route-home');
      mkdirSync(join(home, '.claude'), { recursive: true });
      const userBaseUrl = (value: string) => writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: value } }));
      scene.engineSpawn = { capabilities: OLDER, answers: { 'engine.models': (input) => (STRICT.parse(input), CATALOGUE) } };
      await scene.start({ routeResolution: { env: async () => ({ HOME: home }), systemRoot: join(scene.root, 'route-system') } });
      const app = await scene.app();
      const models = async (input: Record<string, unknown>) => {
        const answer = await app.request('engine.models', input);
        expect(answer).toMatchObject({ ok: true });
        return { sent: scene.lastEngine().named('engine.models').at(-1), values: ((answer.value as typeof CATALOGUE).models).map((m) => m.value) };
      };
      expect(await models({ refresh: false, route: 'direct' })).toEqual({ sent: { refresh: false, gateway: 'direct' }, values: ['claude/astra', 'sonnet'] });
      userBaseUrl(RELAY_URL);
      expect((await models({ refresh: false, route: 'machine', gateway: 'direct' })).sent).toEqual({ refresh: false, gateway: 'gateway' });
      userBaseUrl(OTHER);
      expect((await models({ refresh: true, route: 'machine', gateway: 'gateway' })).sent).toEqual({ refresh: true, gateway: 'direct' });
      writeFileSync(join(home, '.claude', 'settings.json'), '{ not json'); // uncertain: the held legacy value, no gateway model
      expect(await models({ refresh: false, route: 'machine', gateway: 'gateway' })).toEqual({ sent: { refresh: false, gateway: 'gateway' }, values: ['sonnet'] });
      expect(await models({ refresh: false })).toEqual({ sent: { refresh: false }, values: ['claude/astra', 'sonnet'] }); // no route: as it is
    });

    it('sends a host that lists the machine route the request unchanged', async () => {
      scene.engineSpawn = { answers: { 'engine.models': () => CATALOGUE } };
      const daemon = await scene.start({ routeResolution: { env: async () => ({ HOME: join(scene.root, 'route-home') }), systemRoot: join(scene.root, 'route-system') } });
      const app = await scene.app();
      await app.request('engine.ping', {}); // the host's welcome, its capabilities with it, is read once it is linked
      await until(() => daemon.hosts.peer('engine-host') !== null);
      expect(await app.request('engine.models', { refresh: false, route: 'machine', gateway: 'gateway' })).toMatchObject({ ok: true });
      expect(scene.lastEngine().named('engine.models')).toEqual([{ refresh: false, route: 'machine', gateway: 'gateway' }]);
    });
  });

  it('host.interest: the union across two attachments, a remote viewer and a recycle goes upstream', async () => {
    const daemon = await scene.start();
    const first = await scene.app();
    await first.request('host.interest', { sessions: ['a', 'b'] });
    const engine = scene.lastEngine();
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['a', 'b'] }), 3_000, 'the welcome’s send'); // asked before the recycle's welcome, it goes up with it
    daemon.services.interest.report('viewer-1', ['z' as AppSessionId]);
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['a', 'b', 'z'] }));
    first.leave();
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['z'] }), 5_000, 'the departure’s union');
    const second = await scene.app();
    await second.request('host.interest', { sessions: ['c'] });
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['c', 'z'] }), 3_000, 'the welcome’s send'); // asked before the recycle's welcome, it goes up with it
    // each recycled link starts with the union (an attach recycles)
    expect(engine.supervisor.connections.length).toBeGreaterThanOrEqual(4);
  });

  // perf-under-load M12 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Interfaces §G, DL-52): the app's
  // shown set goes upstream with the union; a remote viewer's sessions are shown (no reader reports whether its page is
  // visible); an app that names none, or an engine host of an earlier minor, gets the set alone, today's reading
  it('host.interest: the app’s shown set goes upstream with a remote viewer’s, which is shown', async () => {
    const daemon = await scene.start();
    const app = await scene.app();
    await app.request('host.interest', { sessions: ['a', 'b'], shown: ['a'] });
    const engine = scene.lastEngine();
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['a', 'b'], shown: ['a'] }), 3_000, 'the welcome’s send');
    daemon.services.interest.report('viewer-1', ['z' as AppSessionId]);
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['a', 'b', 'z'], shown: ['a', 'z'] }));
    await app.request('host.interest', { sessions: ['a', 'b'], shown: ['b'] }); // a tab switch
    expect(engine.named('host.interest').at(-1)).toEqual({ sessions: ['a', 'b', 'z'], shown: ['b', 'z'] });
    await app.request('host.interest', { sessions: ['a'] }); // an older app: all it holds is shown
    expect(engine.named('host.interest').at(-1)).toEqual({ sessions: ['a', 'z'] });
  });

  // perf-under-load M14 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3, Interfaces §G): the
  // app's attended set goes upstream beside its shown set; a remote viewer's sessions are shown and attended (no reader
  // reports its page's visibility); an app that names no attended set, or an engine host of an earlier minor, gets no
  // attended list, today's rule
  it('host.interest: the app’s shown and attended sets go upstream with a remote viewer’s, which hold as attended', async () => {
    const daemon = await scene.start();
    const app = await scene.app();
    await app.request('host.interest', { sessions: ['a', 'b'], shown: ['a', 'b'], attended: ['a'] });
    const engine = scene.lastEngine();
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['a', 'b'], shown: ['a', 'b'], attended: ['a'] }), 3_000, 'the welcome’s send'); // asked before the recycle's welcome, it goes up with it
    daemon.services.interest.report('viewer-1', ['z' as AppSessionId]);
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['a', 'b', 'z'], shown: ['a', 'b', 'z'], attended: ['a', 'z'] }));
    await app.request('host.interest', { sessions: ['a', 'b'], shown: ['b'], attended: [] }); // the window lost focus
    expect(engine.named('host.interest').at(-1)).toEqual({ sessions: ['a', 'b', 'z'], shown: ['b', 'z'], attended: ['z'] });
    await app.request('host.interest', { sessions: ['a'] }); // an older app: its whole set holds
    expect(engine.named('host.interest').at(-1)).toEqual({ sessions: ['a', 'z'] });
  });

  // the M14 review's fourth item: the two fallbacks are independent (Interfaces §G): an app that names what it shows and
  // not what it attends keeps its shown set through the relay, and its whole set still holds (no attended list)
  it('host.interest: an app’s shown set without an attended one goes upstream as shown, with no attended list', async () => {
    const daemon = await scene.start();
    const app = await scene.app();
    await app.request('host.interest', { sessions: ['a', 'b'], shown: ['a'] });
    const engine = scene.lastEngine();
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['a', 'b'], shown: ['a'] }), 3_000, 'the welcome’s send');
    daemon.services.interest.report('viewer-1', ['z' as AppSessionId]);
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['a', 'b', 'z'], shown: ['a', 'z'] }));
  });

  // M14's review: interest asked while the engine host's link has no welcome is kept, answered at once and sent whole at
  // the next welcome; nothing waits on the welcome, which a failed recycle never brings
  it('host.interest: asked while the link has no welcome, it is answered at once, and goes upstream whole at the welcome', async () => {
    const daemon = await scene.start();
    const app = await scene.app();
    expect(daemon.hosts.peer('engine-host'), 'the attach’s recycle under way').toBeNull();
    expect(await app.request('host.interest', { sessions: ['a'], shown: ['a'] }, 1_000)).toMatchObject({ ok: true });
    await until(() => JSON.stringify(scene.lastEngine().named('host.interest').at(-1)) === JSON.stringify({ sessions: ['a'], shown: ['a'] }), 3_000, 'the welcome’s send');
  });

  it('host.interest: a recycle that never welcomes leaves no request waiting on it', async () => {
    const daemon = await scene.start();
    const app = await scene.app();
    expect(daemon.hosts.peer('engine-host'), 'the attach’s recycle under way').toBeNull();
    scene.engineSpawn = { answer: 'silent' };
    await scene.lastEngine().supervisor.die({ keepLock: true }); // the recycle fails; the relaunch never welcomes
    expect(await app.request('host.interest', { sessions: ['a'], shown: ['a'] }, 1_000)).toMatchObject({ ok: true });
    expect(app.closed).toBe(false);
    expect(daemon.hosts.peer('engine-host')).toBeNull();
  });

  // M12's review: a report whose `shown` is malformed is answered as bad input by mawsd itself. It is not forwarded as
  // it came (an older engine host would read its `sessions` alone and replace the union, dropping the readers' holds),
  // and the last accepted report stands.
  it('host.interest: a malformed shown is refused by mawsd, never forwarded, and the last report stands', async () => {
    const daemon = await scene.start();
    const app = await scene.app();
    await app.request('host.interest', { sessions: ['a'], shown: ['a'] });
    const engine = scene.lastEngine();
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['a'], shown: ['a'] }), 3_000, 'the welcome’s send');
    daemon.services.interest.report('viewer-1', ['z' as AppSessionId]);
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['a', 'z'], shown: ['a', 'z'] }));
    const sent = engine.named('host.interest').length;
    for (const shown of [[1], 'a', [null]]) {
      expect(await app.request('host.interest', { sessions: ['b'], shown })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    }
    expect(await app.request('host.interest', { sessions: 'b' })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(engine.named('host.interest')).toHaveLength(sent); // nothing went upstream
    daemon.services.interest.report('viewer-1', ['y' as AppSessionId]); // the app's last accepted report still stands
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['a', 'y'], shown: ['a', 'y'] }));
  });

  // M12's confirming review: mawsd reads the report as the cross-build contract does: a key it does not know (a newer
  // app of the same major) is dropped and the rest taken; a known key with a bad value is still refused
  it('host.interest: an unknown optional key from a newer app is dropped, and the report taken', async () => {
    await scene.start();
    const app = await scene.app();
    expect(await app.request('host.interest', { sessions: ['a', 'b'], shown: ['a'], later: ['b'] })).toMatchObject({ ok: true });
    const engine = scene.lastEngine();
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['a', 'b'], shown: ['a'] }), 3_000, 'the report, without the unknown key');
    expect(await app.request('host.interest', { sessions: ['c'], shown: [1], later: true })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(engine.named('host.interest').at(-1)).toEqual({ sessions: ['a', 'b'], shown: ['a'] });
  });

  it('host.interest: an engine host of an earlier minor is sent the set alone', async () => {
    scene.engineSpawn = { minor: INTEREST_SHOWN_MINOR - 1 };
    const daemon = await scene.start();
    const app = await scene.app();
    await until(() => daemon.hosts.peer('engine-host') !== null);
    await app.request('host.interest', { sessions: ['a', 'b'], shown: ['a'] });
    expect(scene.lastEngine().named('host.interest').at(-1)).toEqual({ sessions: ['a', 'b'] });
  });

  // M14: an engine host of `shown`'s minor and not `attended`'s is sent the shown list alone, so it holds the whole set
  it('host.interest: an engine host of shown’s minor and not attended’s is sent no attended list', async () => {
    scene.engineSpawn = { minor: INTEREST_ATTENDED_MINOR - 1 };
    const daemon = await scene.start();
    const app = await scene.app();
    await until(() => daemon.hosts.peer('engine-host') !== null);
    await app.request('host.interest', { sessions: ['a', 'b'], shown: ['a'], attended: ['a'] });
    expect(scene.lastEngine().named('host.interest').at(-1)).toEqual({ sessions: ['a', 'b'], shown: ['a'] });
  });

  it('host.stopAll parks the engine host (nothing respawns), and the next attach wakes a fresh one', async () => {
    let stopped: StandIn | null = null;
    scene.engineSpawn = {
      answers: {
        'host.stopAll': () => {
          stopped = scene.lastEngine();
          setTimeout(() => void stopped!.supervisor.die(), 10); // it exits once every session is stopped
          return { stopped: 0 };
        },
      },
    };
    const daemon = await scene.start();
    const app = await scene.app();
    expect(await app.request('host.stopAll')).toMatchObject({ ok: true });
    await until(() => daemon.hosts.parked('engine-host'), 3_000, 'the park');
    await until(() => app.closed, 3_000, 'the app’s connection to close');
    await sleep(200);
    expect(scene.spawn).toHaveBeenCalledOnce();
    const next = await scene.app();
    expect(scene.spawn).toHaveBeenCalledTimes(2);
    expect(next.first).toMatchObject({ t: 'welcome', pid: scene.lastEngine().pid });
    expect(next.first!.pid).not.toBe(stopped!.pid);
  });

  it('host.configure sets the park clock: with no app and no interest the engine host is asked to exit when idle after it', async () => {
    const daemon = await scene.start();
    const app = await scene.app();
    await app.request('host.configure', { idleExitMs: 200 });
    const engine = scene.lastEngine();
    expect(engine.named('host.configure')).toEqual([{ idleExitMs: 200 }]); // forwarded
    app.leave();
    await until(() => engine.supervisor.exits.includes('idle'), 3_000, 'exit idle');
    expect(daemon.hosts.parked('engine-host')).toBe(false); // armed only: the host decides when it is idle
    const back = await scene.app(); // an attach disarms it
    expect(back.welcomed()).toBe(true);
    await until(() => engine.named('host.exitWhenIdle').some((input) => JSON.stringify(input) === JSON.stringify({ armed: false })), 3_000, 'the disarm');
  });

  it('a refuse replaced from the upstream (an embedded app took the engine host) ends mawsd with exit 0', async () => {
    await scene.start();
    const app = await scene.app();
    const engine = scene.lastEngine();
    const embedded = await scene.app('engine-host', { token: engine.supervisor.token }).catch(() => null); // mawsd's socket: refused
    expect(embedded?.welcomed() ?? false).toBe(false);
    const taker = await RawApp.connect(scene.profile.socketPath, engine.supervisor.token);
    scene.apps.push(taker);
    expect(taker.welcomed()).toBe(true);
    await until(() => scene.exits.includes(0), 5_000, 'mawsd’s exit');
    expect(scene.logs.some((line) => line.includes('the engine-host was taken by another client'))).toBe(true);
    await until(() => app.closed);
  });

  // M5 review: a quit's departure recycle must not override a deliberate exit
  for (const asked of ['host.stopAll', 'exit now'] as const) {
    it(`${asked} then the app's draining close at once: one spawn, and the host parks (the departure does not reconnect it)`, async () => {
      const exitLater = (self: FakeSupervisor) => void setTimeout(() => void self.die(), 100);
      scene.engineSpawn = { onExitNow: exitLater, answers: { 'host.stopAll': () => (exitLater(scene.lastEngine().supervisor), { stopped: 0 }) } };
      const daemon = await scene.start();
      const app = await scene.app();
      app.ready();
      if (asked === 'host.stopAll') expect(await app.request('host.stopAll')).toMatchObject({ ok: true });
      else {
        await app.request('engine.ping'); // the attach's recycle is over
        app.exit('now');
        await until(() => scene.lastEngine().supervisor.exits.includes('now'));
      }
      app.leave(); // main's quit right after
      await until(() => daemon.hosts.parked('engine-host'), 3_000, 'the park');
      await sleep(300);
      expect(scene.spawn).toHaveBeenCalledOnce();
      expect(daemon.hosts.parked('engine-host')).toBe(true);
    });
  }

  it('host.exitWhenIdle is tracked on the link that answers it: armed, the host’s idle exit parks it; disarmed, its exit is a crash', async () => {
    const daemon = await scene.start();
    const app = await scene.app();
    expect(await app.request('host.exitWhenIdle', { armed: true })).toMatchObject({ ok: true }); // sent just after the attach
    const first = scene.lastEngine();
    expect(first.named('host.exitWhenIdle')).toEqual([{ armed: true }]);
    app.leave(); // the departure's recycle keeps the arming (per process)
    await until(() => app.closed);
    await until(() => daemon.hosts.snapshot('engine-host').state === 'ready', 3_000, 'the fresh link');
    await first.supervisor.die(); // it exits once idle
    await until(() => daemon.hosts.parked('engine-host'), 3_000, 'the park');
    await sleep(200);
    expect(scene.spawn).toHaveBeenCalledOnce();

    const back = await scene.app(); // wakes a fresh one
    expect(scene.spawn).toHaveBeenCalledTimes(2);
    await back.request('host.exitWhenIdle', { armed: true });
    await back.request('host.exitWhenIdle', { armed: false });
    await scene.lastEngine().supervisor.die({ keepLock: true }); // a crash now
    await until(() => scene.spawn.mock.calls.length === 3, 3_000, 'the crash ladder’s relaunch');
    expect(daemon.hosts.parked('engine-host')).toBe(false);
  });

  it('exit idle from the app is ignored; exit now makes the engine host exit and park', async () => {
    const daemon = await scene.start();
    const app = await scene.app();
    const engine = scene.lastEngine();
    app.exit('idle');
    await sleep(100);
    expect(engine.supervisor.exits).toEqual([]);
    app.exit('now');
    await until(() => engine.supervisor.exits.includes('now'));
    await until(() => daemon.hosts.parked('engine-host'), 3_000, 'the park');
    await sleep(200);
    expect(scene.spawn).toHaveBeenCalledOnce();
  });
});

describe('the ready line, the recycle and the burst', () => {
  it('no event before the app’s ready, the burst after it; an event between attachments reaches the next app in its burst', async () => {
    await scene.start();
    const first = await scene.app();
    const engine = scene.lastEngine();
    const linksAtWelcome = engine.supervisor.connections.length;
    await until(() => engine.supervisor.connections.length > linksAtWelcome || linksAtWelcome >= 2, 3_000, 'the recycle at attach');
    await sleep(100);
    expect(engine.send({ n: 1 })).toBe(false); // the recycled link has not said ready: held for the burst
    await sleep(50);
    expect(first.events()).toEqual([]);
    first.ready();
    await until(() => first.events().length === 1, 3_000, 'the burst');
    expect(first.events()).toEqual([{ n: 1 }]);
    expect(engine.send({ n: 2 })).toBe(true);
    await until(() => first.events().length === 2);
    const linksBefore = engine.supervisor.connections.length;
    first.leave();
    await until(() => first.closed, 3_000, 'the departure');
    await until(() => engine.supervisor.connections.length > linksBefore, 3_000, 'the recycle at departure');
    await sleep(100);
    expect(engine.send({ n: 3 })).toBe(false); // between attachments: held
    const second = await scene.app();
    second.ready();
    await until(() => second.events().length === 1, 3_000, 'the second burst');
    expect(second.events()).toEqual([{ n: 3 }]);
    expect(first.events()).toEqual([{ n: 1 }, { n: 2 }]);
  });
});

describe('the departure drains both hops', () => {
  // Main leaves with its real draining close (the host supervisor's stop); an event the engine host writes as mawsd
  // takes the departure (before it sees mawsd's end) reaches the departing app, one written after reaches the next app.
  // `stall`: the upstream writes the in-flight event `emitMs` after the departure and closes its side at `closeMs` (by
  // default it writes it at once, as mawsd takes the departure, and closes at mawsd's end).
  async function departure(halfOpen: boolean, stall: { emitMs: number; closeMs: number } | null = null) {
    const daemon = await scene.start({ halfOpen });
    const main = scene.appHosts();
    const departing: unknown[] = [];
    main.onRaw('engine-host', (message) => void departing.push(message.payload));
    await main.start();
    const engine = scene.lastEngine();
    await until(() => engine.emitRaw('probe.event', { n: 0 }), 3_000, 'main ready');
    await until(() => departing.length === 1);
    daemon.services.onAttachment((attached) => {
      if (attached) return;
      if (!stall) return void engine.send({ n: 1 }); // written before the upstream sees mawsd's end
      // The host is still writing as mawsd's end arrives: its side stays open past that end (half-open), and it closes
      // only at `closeMs`, as a host busy writing would.
      const link = engine.supervisor.connections.at(-1)!;
      link.allowHalfOpen = true;
      setTimeout(() => void engine.send({ n: 1 }), stall.emitMs);
      setTimeout(() => void link.end(), stall.closeMs);
    });
    const began = Date.now();
    await main.stop(); // its real draining close, ended when mawsd ends the app's side
    const appSideEndedMs = Date.now() - began;
    await until(() => daemon.hosts.snapshot('engine-host').state === 'ready', 5_000, 'the fresh link');
    await sleep(150);
    engine.send({ n: 2 }); // after: held for the next app
    const second = await scene.app();
    second.ready();
    await until(() => second.events().length >= 1, 3_000, 'the next burst');
    await sleep(100);
    return { departing, next: second.events(), appSideEndedMs };
  }

  it('a half-open relay: the event in flight reaches the departing app, the next one the next app, neither lost nor doubled', async () => {
    const { departing, next } = await departure(true);
    expect(departing).toEqual([{ n: 0 }, { n: 1 }]);
    expect(next).toEqual([{ n: 2 }]);
  });

  it('the same scene with a relay that is not half-open loses the event in flight (the test discriminates)', async () => {
    const { departing, next } = await departure(false);
    expect(departing).toEqual([{ n: 0 }]);
    expect(next).toEqual([{ n: 2 }]);
  });

  it('an event the upstream writes later but inside the 500 ms bound still reaches the departing app', async () => {
    const { departing, next, appSideEndedMs } = await departure(true, { emitMs: 200, closeMs: 250 });
    expect(departing).toEqual([{ n: 0 }, { n: 1 }]);
    expect(next).toEqual([{ n: 2 }]);
    expect(appSideEndedMs).toBeGreaterThanOrEqual(200); // the app's side stayed open for it
  });

  it('a stalled upstream: the bound ends the app’s side at 500 ms, inside main’s 1 s grace, and what comes after is counted lost', async () => {
    const { departing, next, appSideEndedMs } = await departure(true, { emitMs: 700, closeMs: 800 });
    expect(appSideEndedMs).toBeGreaterThanOrEqual(450);
    expect(appSideEndedMs).toBeLessThan(950); // mawsd's bound, not main's grace, ended it
    expect(departing).toEqual([{ n: 0 }]);
    expect(next).toEqual([{ n: 2 }]); // the host counted n 1 delivered: a consumer's death would lose it too
    await until(() => scene.logs.some((line) => line.includes('1 events the engine-host wrote before it saw the app\'s end came after its side ended and were lost')), 3_000, 'the lost count');
  });
});

describe('document channels', () => {
  it('relay both ways on the app’s channel numbers; an app’s documents.open at 2^31 is closed with reason host', async () => {
    await scene.start();
    const app = await scene.app();
    app.post({ t: 'documents.open', channel: 1, artifactId: ARTIFACT, actor: ACTOR });
    const engine = scene.lastEngine();
    await until(() => engine.docs.length === 1, 3_000, 'the channel upstream');
    expect(engine.docs[0]!.message).toMatchObject({ artifactId: ARTIFACT, actor: ACTOR });
    app.port!.postDoc(1, Uint8Array.of(1, 2, 3));
    await until(() => app.frames.length === 1, 3_000, 'the echo');
    expect(engine.docs[0]!.frames).toEqual([Uint8Array.of(1, 2, 3)]);
    expect(app.frames).toEqual([{ channel: 1, bytes: Uint8Array.of(1, 2, 3, 0xff) }]);
    app.post({ t: 'documents.open', channel: 2 ** 31, artifactId: ARTIFACT, actor: ACTOR });
    await until(() => app.messages.some((message) => message.t === 'documents.closed'), 3_000, 'the close');
    expect(app.messages.filter((message) => message.t === 'documents.closed')).toEqual([{ t: 'documents.closed', channel: 2 ** 31, reason: 'host' }]);
    expect(engine.docs).toHaveLength(1);
    app.post({ t: 'documents.close', channel: 1 });
    await until(() => engine.docs[0]!.closed, 3_000, 'the app’s close upstream');
  });
});

// P5 O3-D M2 (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §A and §B): the seam and the front in the
// daemon, over a stand-in of the services chunk (the real spine inside the seam is daemon-spine.test.ts's)
describe('the spine (P5 O3-D M2)', () => {
  // The services chunk as the seam loads it: the real lock, data and a root that registers one command
  function standInChunk() {
    const loads = vi.fn();
    const stops = vi.fn();
    const deps: SpineDeps[] = []; // what each load's root was started with
    const load = async (): Promise<SpineEntry> => {
      loads();
      return {
        takeSpineLock,
        openSpineData: async (_profile, { lock }) => ({ lock: lock!, refused: lock!.refused, machineSettings: null as never, paths: { client: '', machine: '' } }),
        startSpine: (started) => {
          deps.push(started);
          started.bus.register('session.launchMode', () => ({ mode: 'index' }));
          return { view: { engineStatuses: () => [], on: () => () => {} } as never, settled: async () => {}, busy: () => false, stop: stops };
        },
      };
    };
    return { load, loads, stops, deps };
  }

  it('loads the services chunk only at the first spine command, answers it on machine.sock, and daemon.status carries the spine', async () => {
    const chunk = standInChunk();
    await scene.start({ spine: { load: chunk.load } });
    const client = await scene.app('machine');
    expect(await client.request('machine.identity')).toMatchObject({ ok: true, value: { ref: expect.any(String), project: expect.any(Object) } });
    expect(await client.request('daemon.status')).toMatchObject({ ok: true, value: { spine: { state: 'cold', refused: null, loadedAt: null, heldDropped: 0 } } });
    expect(chunk.loads).not.toHaveBeenCalled();
    expect(await client.request('session.launchMode')).toMatchObject({ ok: true, value: { mode: 'index' } });
    expect(chunk.loads).toHaveBeenCalledOnce();
    expect(await client.request('daemon.status')).toMatchObject({ ok: true, value: { spine: { state: 'loaded', loadedAt: expect.any(String) } } });
    expect(scene.logs).toContainEqual(expect.stringMatching(/^\[spine\] loaded in \d+ ms$/));
  });

  // M5b fix round 3 (D): daemon.e2eSeam answers only for a mawsd started under MAWS_E2E=1, read from its own environment at
  // its start: a daemon started without it refuses, though its environment says so later, and nothing a request carries
  // changes that
  it('refuses daemon.e2eSeam unless mawsd was started under MAWS_E2E=1, whatever its environment says later', async () => {
    const seams = globalThis as { __maws_scenario?: { advanceTo(ms: number): void } };
    const played: number[] = [];
    seams.__maws_scenario = { advanceTo: (ms) => void played.push(ms) };
    try {
      const env: NodeJS.ProcessEnv = { MAWS_USER_DATA: scene.root };
      await scene.start({ env });
      env.MAWS_E2E = '1';
      const client = await scene.app('machine');
      expect(await client.request('daemon.e2eSeam', { seam: 'scenario.advanceTo', ms: 3000 })).toMatchObject({ ok: false, error: { message: 'daemon.e2eSeam is refused: mawsd was not started under MAWS_E2E=1' } });
      expect(played).toEqual([]);
    } finally {
      delete seams.__maws_scenario;
    }
  });

  it('plays the e2e’s spine seams in mawsd when it was started under MAWS_E2E=1', async () => {
    const seams = globalThis as { __maws_scenario?: { advanceTo(ms: number): void } };
    const played: number[] = [];
    seams.__maws_scenario = { advanceTo: (ms) => void played.push(ms) };
    try {
      await scene.start({ env: { MAWS_USER_DATA: scene.root, MAWS_E2E: '1' } });
      const client = await scene.app('machine');
      expect(await client.request('daemon.e2eSeam', { seam: 'scenario.advanceTo', ms: 3000 })).toMatchObject({ ok: true });
      expect(played).toEqual([3000]);
    } finally {
      delete seams.__maws_scenario;
    }
  });

  // D38, O10 M9's last piece: the enrollment machine.identity's project and the spine's org projects read is the endpoint
  // module's in process (D16's injected source); while it holds none the answer is the one before it
  it('machine.identity’s project and the spine’s enrollment are the endpoint’s in-process enrollment, and none while it holds none', async () => {
    let held: { name: string; org: string } | null = null;
    const endpoint: EndpointModule = { start: async () => {}, stop: async () => {}, status: () => null, enrollment: () => held, cli: async () => ({ code: 0, out: '' }) };
    const chunk = standInChunk();
    await scene.start({ endpoint, spine: { load: chunk.load } });
    const client = await scene.app('machine');
    const identity = async () => ((await client.request('machine.identity')) as { ok: true; value: MachineIdentity }).value;
    const before = await identity();
    expect(before.project).toEqual({ key: machineKey(before.ref), name: before.name, smnsId: null });
    held = { name: 'mini', org: 'org-local' };
    expect(await identity()).toEqual({ ...before, project: { ...before.project, smnsId: machineProjectId('org-local', 'mini') } });
    expect(await client.request('session.launchMode')).toMatchObject({ ok: true });
    expect(chunk.deps).toHaveLength(1);
    expect(chunk.deps[0]!.enrollment?.()).toEqual({ org: 'org-local', machine: 'mini' });
    held = null;
    expect(chunk.deps[0]!.enrollment?.()).toBeNull();
    expect(await identity()).toEqual(before);
  });

  // P5 O3-D M4 (Interfaces §B, acceptance 8's endpoint half): the endpoint's reach over the real DaemonServices, with no
  // app: dispatch('machine', …) loads the spine and answers from it, the spine's events come with owner `machine`, and
  // its project rows are checkouts the endpoint knows while its view is available
  it('the endpoint reaches the spine: its machine dispatch, its events with owner machine, and its projects as known checkouts', async () => {
    let services: DaemonServices | null = null;
    const endpoint: EndpointModule = { start: async (started) => void (services = started), stop: async () => {}, status: () => null, enrollment: () => null, cli: async () => ({ code: 0, out: '' }) };
    let unavailable: string | null = null;
    let root: SpineDeps | null = null;
    const readers: unknown[] = [];
    const load = async (): Promise<SpineEntry> => ({
      takeSpineLock,
      openSpineData: async (_profile, { lock }) => ({ lock: lock!, refused: lock!.refused, machineSettings: null as never, paths: { client: '', machine: '' } }),
      startSpine: (started) => {
        root = started;
        started.bus.register('session.list', (_input, context) => (readers.push(context.reader), { sessions: [], revision: 1 }));
        const rows = [{ id: 'p1', name: 'maws', directory: '/work/maws', order: 0, createdAt: '2026-10-29T00:00:00.000Z' }];
        return { view: { engineStatuses: () => [], on: () => () => {}, unavailable: () => unavailable, projectRows: () => rows } as never, settled: async () => {}, busy: () => false, stop: () => {} };
      },
    });
    const daemon = await scene.start({ endpoint, spine: { load } });
    const heard: [string, string][] = [];
    services!.onEvent((owner, message) => void heard.push([owner, message.name]));
    expect(daemon.projects.known('/work/maws')).toBe(false); // cold: no view to read
    expect(await services!.dispatch('machine', 'session.list', { includeArchived: false })).toMatchObject({ ok: true, value: { sessions: [], revision: 1 } });
    expect(daemon.projects.known('/work/maws')).toBe(true);
    expect(daemon.projects.known('/work/other')).toBe(false);
    // P5 O8 M6a (Interfaces §P): the reader the endpoint names reaches the handler's context
    expect(await services!.dispatch('machine', 'session.list', { includeArchived: false }, undefined, 'b'.repeat(32))).toMatchObject({ ok: true });
    expect(readers).toEqual([undefined, 'b'.repeat(32)]);
    root!.bus.emit('attention.changed', { appSessionId: 'app-1' as AppSessionId, items: [] });
    expect(heard).toContainEqual(['machine', 'attention.changed']);
    unavailable = 'launch mode scenario'; // D11: a scenario's view lends the endpoint no checkout
    expect(daemon.projects.known('/work/maws')).toBe(false);
  });

  // D38: re-execution is a switch, off by default (SPINE_REEXECUTE_DEFAULT); MAWS_SPINE_REEXECUTE=1 turns it on for one
  // unit daemon (the measured scene's seam); a private daemon never re-executes
  it('released after the quiet period: a unit daemon stays unless MAWS_SPINE_REEXECUTE=1, then exits 75; a private one stays even with it', async () => {
    expect(SPINE_REEXECUTE_DEFAULT).toBe(false);
    for (const [kind, reexecute] of [['unit', false], ['unit', true], ['private', true]] as const) {
      const chunk = standInChunk();
      const exits = scene.exits.length;
      const env = { MAWS_USER_DATA: scene.root, MAWS_SPINE_QUIET_MS: '50', ...(reexecute && { MAWS_SPINE_REEXECUTE: '1' }) };
      const daemon = await scene.start({ kind, spine: { load: chunk.load }, env });
      const client = await scene.app('machine');
      expect(await client.request('session.launchMode')).toMatchObject({ ok: true });
      client.destroy();
      await until(() => scene.logs.includes('[spine] released'), 5_000, 'the release');
      expect(chunk.stops).toHaveBeenCalledOnce();
      if (kind === 'unit' && reexecute) {
        await until(() => scene.exits.length > exits, 5_000, 'the re-execution');
        expect(scene.exits.slice(exits)).toEqual([75]);
        expect(scene.logs).toContainEqual('exited (spine released, code 75)');
      } else {
        await sleep(50);
        expect(scene.exits.slice(exits), `${kind}${reexecute ? ' with the variable' : ''}`).toEqual([]);
        expect((await daemon.status()).spine).toMatchObject({ state: 'cold' });
        expect(await (await scene.app('machine')).request('session.launchMode')).toMatchObject({ ok: true }); // loads again in the same process
        await daemon.stop('test');
      }
      scene.logs.length = 0;
    }
  });
});

// P5 O5 M2 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, M2's Proves; Interfaces §A, §C): the artifact endpoint
// at start step 6, beside the other sockets: private like them, its welcome capability on every socket, its answers
// resolved through the engine host (woken for them, the spine left cold), its state in daemon.status, gone at the exit.
describe('the artifact endpoint (P5 O5 M2)', () => {
  const PAGE_ID = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';
  const pageFile = () => {
    const file = join(scene.root, 'page.html');
    writeFileSync(file, '<!doctype html><head></head><p>M2</p>');
    return file;
  };

  it('serves artifacts.sock 0600 beside the other sockets, and every welcome lists machine.artifacts', async () => {
    await scene.start();
    expect(scene.paths.artifactsSocket).toBe(join(scene.paths.socketDir, 'artifacts.sock'));
    expect(statSync(scene.paths.artifactsSocket).isSocket()).toBe(true);
    expect(mode(scene.paths.artifactsSocket)).toBe(0o600);
    expect(scene.logs).toContain(`listening on ${scene.paths.artifactsSocket}`);
    for (const socket of ['machine', 'engine-host'] as const) {
      const app = await scene.app(socket);
      expect(app.first?.capabilities, socket).toContain('machine.artifacts');
    }
  });

  it('answers a page through the engine host’s artifacts.content, waking it and leaving the spine cold; daemon.status counts it', async () => {
    const path = pageFile();
    scene.engineSpawn = { answers: { 'artifacts.content': () => ({ revision: 1, kind: 'html', name: 'index.html', size: 0, sha256: 'x', path }) } };
    const daemon = await scene.start();
    expect(daemon.hosts.parked('engine-host')).toBe(true);
    const page = await fetchOverSocket(scene.paths.artifactsSocket, new Request(`maws-artifact://${PAGE_ID}/live/index.html`));
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<p>M2</p>');
    expect(scene.lastEngine().named('artifacts.content')).toEqual([{ artifactId: PAGE_ID, path: 'index.html' }]);
    const status = await daemon.status();
    expect(status.artifacts).toEqual({ loaded: true, requests: 1 });
    expect(status.spine?.state).toBe('cold');
    const fetched = await daemon.services.artifacts.fetch({ url: `maws-artifact://${PAGE_ID}/live/index.html`, method: 'GET', range: 'bytes=0-8' });
    expect(fetched.status).toBe(206);
    expect(await new Response(fetched.body).text()).toBe('<!doctype');
  });

  it('loads nothing for the endpoint at the start', async () => {
    const daemon = await scene.start();
    expect((await daemon.status()).artifacts).toEqual({ loaded: false, requests: 0 });
    expect(scene.logs.some((line) => line.includes('artifact endpoint'))).toBe(false);
  });

  it('removes artifacts.sock at the exit, and the proxy then reads the endpoint as not running', async () => {
    const daemon = await scene.start();
    await daemon.stop('test');
    expect(existsSync(scene.paths.artifactsSocket)).toBe(false);
    expect((await fetchOverSocket(scene.paths.artifactsSocket, new Request(`maws-artifact://${PAGE_ID}/live/index.html`))).status).toBe(503);
  });

  it('refuses to start over a symlink at artifacts.sock (exit 1), leaving it in place', async () => {
    mkdirSync(scene.paths.dir, { recursive: true, mode: 0o700 });
    chmodSync(scene.paths.dir, 0o700);
    const elsewhere = join(scene.root, 'elsewhere.sock');
    writeFileSync(elsewhere, '');
    symlinkSync(elsewhere, scene.paths.artifactsSocket);
    await expect(scene.start()).rejects.toThrow('did not start');
    expect(scene.exits).toEqual([1]);
    expect(scene.logs.some((line) => line.startsWith('fatal: cannot listen') && line.includes(scene.paths.artifactsSocket))).toBe(true);
    expect(readFileSync(elsewhere, 'utf8')).toBe('');
  });
});

import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostEmit } from '@shared/host/runtime';
import { ATTACHMENT_CAPABILITY, SOCKET_PROTOCOL } from '@shared/host/socket-protocol';
import { WIRE_MINOR } from '@shared/ipc/wire';
import { wireFingerprint } from '@shared/ipc/wire-fingerprint';
import { connectLines, type LineClient } from '../../test/support/socket-lines';
import { START_EXIT_ABORTED, START_EXIT_HELD, startSupervisor, type DetachedOptions, type RunningSupervisor, type SupervisorLife } from './detached';
import { Supervision, type SupervisorExit } from './supervision';
import { registerAttachment } from './attachment';
import { readLive, writeLive } from './live-ledger';
import { buildIdOf, isAlive, procStartOf, readLock, requestStop, SUPERVISOR_FILES } from './supervisor-files';
import { invalidateShellEnvironment } from '@shared/host/shell-env';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

// procStartOf stays the real one unless a case makes one `ps` fail
vi.mock('./supervisor-files', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./supervisor-files')>();
  return { ...actual, procStartOf: vi.fn(actual.procStartOf) };
});
// Task 2.5: the shell capture's cache is dropped at a client's welcome; the capture itself is never run here
vi.mock('@shared/host/shell-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/host/shell-env')>();
  return { ...actual, invalidateShellEnvironment: vi.fn() };
});

const until = (check: () => boolean, timeout = 3_000) => vi.waitFor(() => expect(check()).toBe(true), { timeout, interval: 5 });

let root: string;
let dir: string;
let modulePath: string;
const running: RunningSupervisor[] = [];
const clients: LineClient[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-det-'));
  dir = join(root, 'supervisor');
  modulePath = join(root, 'engine-host.js');
  writeFileSync(modulePath, '// the engine host bundle');
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.socket.destroy();
  for (const supervisor of running.splice(0)) await supervisor.stop('exit');
  rmSync(root, { recursive: true, force: true });
});

function harness(over: Partial<DetachedOptions> = {}) {
  const counts = { liveSessions: 0, rows: 0 };
  const lines: string[] = [];
  const exit = vi.fn<(code: number) => void>();
  const shutdown = vi.fn<(graceMs: number, mode: 'stop' | 'detach') => Promise<void>>(async () => {});
  // the engine host's Supervision in the real entry; here what the entry tells it is recorded, and `leave` exits
  let leave: ((reason: SupervisorExit) => void) | null = null;
  const life = {
    started: vi.fn<SupervisorLife['started']>((_identity, exit) => void (leave = exit)),
    clientChanged: vi.fn<SupervisorLife['clientChanged']>(),
    // P5 O16 M3b: as Supervision does, `exit now` runs the exit order
    exitAsked: vi.fn<SupervisorLife['exitAsked']>((when) => {
      if (when === 'now') leave?.('exit');
    }),
    orphansSwept: vi.fn<SupervisorLife['orphansSwept']>(),
  };
  let emit!: HostEmit;
  const options: DetachedOptions = {
    dir,
    modulePath,
    log: (line) => void lines.push(line),
    counts: () => ({ ...counts }),
    shutdown,
    life,
    ...over,
  };
  const start = async (aborted?: () => boolean, register?: Parameters<typeof startSupervisor>[1]) => {
    const supervisor = await startSupervisor(
      'test',
      register ??
        ((on, e) => {
          on('engine.ping', async () => ({ pid: process.pid, uptimeMs: 1, hostVersion: 'test' }));
          emit = e;
        }),
      options,
      { exit, aborted },
    );
    if (supervisor) running.push(supervisor);
    return supervisor;
  };
  return { counts, lines, exit, shutdown, life, leave: (reason: SupervisorExit) => leave!(reason), start, emit: () => emit('session.brokerItems', { appSessionId: 'app-1', items: [] } as never) };
}

async function connect(capabilities: string[] = []): Promise<LineClient> {
  const lock = readLock(dir)!;
  const client = await connectLines(lock.socketPath);
  clients.push(client);
  client.send({ t: 'hello', protocol: SOCKET_PROTOCOL, token: readFileSync(join(dir, 'host.token'), 'utf8'), minor: WIRE_MINOR, build: buildIdOf(modulePath), capabilities, appPid: 4321 });
  return client;
}

// A socket inode a SIGKILLed listener leaves behind: listened on, then kept by a hard link while the server closes
// (a closing Node server unlinks its own path), so nothing listens and the file is still a socket.
async function leftoverSocket(path: string): Promise<void> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(path, () => resolve()));
  linkSync(path, `${path}.kept`);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  renameSync(`${path}.kept`, path);
}

describe('the detached entry', () => {
  it('takes the lock, writes the token, listens, and serves a client end to end', async () => {
    const host = harness();
    host.counts.liveSessions = 1;
    host.counts.rows = 2;
    const supervisor = await host.start();
    expect(supervisor).not.toBeNull();

    expect(statSync(dir).mode & 0o777).toBe(0o700);
    const lock = readLock(dir)!;
    expect(lock).toMatchObject({ pid: process.pid, procStart: procStartOf(process.pid), protocol: SOCKET_PROTOCOL, buildId: buildIdOf(modulePath), socketPath: join(dir, 'host.sock') });
    expect(readFileSync(join(dir, 'host.token'), 'utf8')).toMatch(/^[0-9a-f]{64}$/);
    expect(statSync(join(dir, 'host.token')).mode & 0o777).toBe(0o600);
    expect(statSync(lock.socketPath).mode & 0o777).toBe(0o600);

    const client = await connect();
    expect(await client.next()).toEqual({ t: 'welcome', protocol: SOCKET_PROTOCOL, minor: WIRE_MINOR, build: lock.buildId, capabilities: ['socket.ptyFrames', 'host.attachment', 'host.render', 'host.connectors', 'host.holder', 'host.browserWork', 'host.followOwners', 'engine.route-machine', 'engine.mawsTools' /* board ticket 421 */, 'engine.provisionalWindow' /* tail-first */, 'engine.prestart' /* ticket 851 */, 'engine.questionSheet' /* the question sheet's C5 */, 'engine.turnBoundStop', 'engine.requestBoundAnswer', 'host.sessionFacts'] /* P5 O3-D: its own list, host.attachment served from M3; P5 O5 M4: host.render; P5 O4 M2: host.connectors; P5 O16 M3b: host.holder; P5 O17 M7: host.browserWork; P5 O7 M8: host.followOwners; P5 O7 M9: engine.route-machine */, pid: process.pid, startedAt: lock.startedAt, liveSessions: 1, rows: 2 });
    client.send({ t: 'req', id: '1', name: 'engine.ping', input: undefined });
    expect(await client.next((line) => (line as { t: string }).t === 'res')).toMatchObject({ id: '1', ok: true, value: { pid: process.pid } });
    client.send({ t: 'ready' });
    await until(() => host.emit());
    expect(await client.next((line) => (line as { t: string }).t === 'evt')).toMatchObject({ name: 'session.brokerItems' });
    expect(host.lines.some((line) => line.includes('client connected: appPid 4321'))).toBe(true);
    expect(host.exit).not.toHaveBeenCalled();
  });

  // P5 O2 M3 (acceptance 9): a directory another process could have touched is refused, not corrected
  it('refuses a supervisor directory more open than 0700, or a symlink, before the lock, naming the path (runDetached: fatal, exit 1)', async () => {
    mkdirSync(dir, { mode: 0o700 });
    chmodSync(dir, 0o755);
    const host = harness();
    await expect(host.start()).rejects.toThrow(`${dir} is mode 0755, more open than 0700`);
    expect(existsSync(join(dir, 'host.lock'))).toBe(false);
    expect(statSync(dir).mode & 0o777).toBe(0o755); // never corrected
    rmSync(dir, { recursive: true });
    const target = mkdtempSync(join(tmpdir(), 'maws-det-target-'));
    symlinkSync(target, dir);
    await expect(harness().start()).rejects.toThrow(`${dir} is a symlink`);
    expect(readdirSync(target)).toEqual([]);
    rmSync(target, { recursive: true });
  });

  it('exits 3 when a live supervisor holds the lock, touching none of its files', async () => {
    const first = harness();
    await first.start();
    const lockBefore = readFileSync(join(dir, 'host.lock'), 'utf8');
    const tokenBefore = readFileSync(join(dir, 'host.token'), 'utf8');
    const second = harness();
    expect(await second.start()).toBeNull();
    expect(second.exit).toHaveBeenCalledExactlyOnceWith(START_EXIT_HELD);
    expect(readFileSync(join(dir, 'host.lock'), 'utf8')).toBe(lockBefore);
    expect(readFileSync(join(dir, 'host.token'), 'utf8')).toBe(tokenBefore);
    const client = await connect();
    expect(await client.next()).toMatchObject({ t: 'welcome' }); // the first still serves
  });

  it('takes over from a SIGKILLed supervisor: a dead pid’s lock and its leftover socket file', async () => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, 'host.lock'), JSON.stringify({ pid: 999_999, procStart: 'gone', protocol: 1, buildId: 'old', socketPath: join(dir, 'host.sock'), startedAt: 'then' }));
    await leftoverSocket(join(dir, 'host.sock')); // the kernel never removes a socket file
    const host = harness();
    expect(await host.start()).not.toBeNull();
    expect(readLock(dir)?.pid).toBe(process.pid);
    const client = await connect();
    expect(await client.next()).toMatchObject({ t: 'welcome' });
  });

  it('runs the exit order on exit now: server closed, sessions stopped, its ledger, socket and lock removed, client closed, exit 0', async () => {
    const host = harness();
    await host.start();
    const owner = { pid: process.pid, procStart: procStartOf(process.pid)! };
    writeLive(dir, owner, []);
    const client = await connect();
    await client.next();
    client.send({ t: 'exit', when: 'now' });
    await until(() => host.exit.mock.calls.length === 1);
    expect(host.exit).toHaveBeenCalledWith(0);
    expect(host.shutdown).toHaveBeenCalledExactlyOnceWith(3_000, 'detach'); // P5 O16 M3b: the hosted rows outlive it
    await client.closed;
    expect(readLive(dir)).toBeNull();
    expect(existsSync(join(dir, 'host.lock'))).toBe(false);
    expect(existsSync(join(dir, 'host.sock'))).toBe(false);
    await expect(connectLines(join(dir, 'host.sock'))).rejects.toThrow();
    expect(host.lines.some((line) => line.includes('exiting (exit)'))).toBe(true);
  });

  // Node unlinks a listening Unix socket's path itself when the server closes (libuv's pipe close), so the socket file
  // goes at step (1) whoever's lock it is; the ownership check guards the lock and the ledger.
  it('the exit order leaves a successor’s lock and ledger alone', async () => {
    const host = harness();
    const supervisor = (await host.start())!;
    const successor = { pid: 999_998, procStart: 'successor' };
    writeFileSync(join(dir, 'host.lock'), JSON.stringify({ ...successor, protocol: 1, buildId: 'b', socketPath: join(dir, 'host.sock'), startedAt: 'now' }));
    writeLive(dir, successor, []);
    await supervisor.stop('exit');
    expect(host.exit).toHaveBeenCalledWith(0);
    expect(readLock(dir)?.pid).toBe(999_998);
    expect(readLive(dir)?.owner).toEqual(successor);
  });

  it('a clean exit removes its lock even when the one `ps` at its start failed (the owner is read back from the lock)', async () => {
    vi.mocked(procStartOf).mockReturnValueOnce(null); // the lock is written with procStart ''
    const host = harness();
    const supervisor = (await host.start())!;
    expect(readLock(dir)?.procStart).toBe('');
    await supervisor.stop('exit');
    expect(host.exit).toHaveBeenCalledWith(0);
    expect(existsSync(join(dir, 'host.lock'))).toBe(false);
  });

  it('a start aborted by a signal after the lock removes the lock and its temporary and exits non-zero', async () => {
    const host = harness();
    expect(await host.start(() => true)).toBeNull();
    expect(host.exit).toHaveBeenCalledExactlyOnceWith(START_EXIT_ABORTED);
    expect(readdirSync(dir)).toEqual([]);
    expect(host.lines.some((line) => line.includes('start aborted'))).toBe(true);
  });

  it('a start aborted by a signal during listen closes the socket and removes the lock', async () => {
    const host = harness();
    let checks = 0;
    expect(await host.start(() => checks++ > 0)).toBeNull(); // not after the lock, then after listen
    expect(host.exit).toHaveBeenCalledExactlyOnceWith(START_EXIT_ABORTED);
    expect(existsSync(join(dir, 'host.lock'))).toBe(false);
    await until(() => !existsSync(join(dir, 'host.sock')));
    expect(host.shutdown).not.toHaveBeenCalled(); // nothing was served, so nothing to stop
  });

  it('a fatal exit stops the sessions but keeps the lock and the ledger for the successor’s staleness check', async () => {
    const host = harness();
    const supervisor = (await host.start())!;
    writeLive(dir, { pid: process.pid, procStart: procStartOf(process.pid)! }, []);
    await supervisor.stop('fatal', 1);
    expect(host.exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(host.shutdown).toHaveBeenCalledOnce();
    expect(readLock(dir)?.pid).toBe(process.pid);
    expect(readLive(dir)).not.toBeNull();
    await supervisor.stop('exit'); // a second stop is the same exit, not another
    expect(host.exit).toHaveBeenCalledOnce();
  });

  // A profile path too long for sun_path puts the socket in a per-profile directory under the tmpdir (socketPathFor);
  // the exit removes that directory once empty, and never what another supervisor put there.
  describe('the tmpdir fallback directory', () => {
    let socketDir: string | null = null; // removed after each case whatever it asserted
    const fallback = async () => {
      dir = join(root, 'p'.repeat(100), 'supervisor');
      const host = harness();
      const supervisor = (await host.start())!;
      socketDir = dirname(supervisor.socketPath);
      return { host, supervisor, socketDir };
    };
    afterEach(() => {
      if (socketDir) rmSync(socketDir, { recursive: true, force: true });
      socketDir = null;
    });

    it('a clean exit removes the fallback directory with its socket', async () => {
      const { host, supervisor, socketDir } = await fallback();
      expect(socketDir).toMatch(/maws-supervisor-[0-9a-f]{12}$/);
      expect(existsSync(supervisor.socketPath)).toBe(true);
      await supervisor.stop('exit');
      expect(host.exit).toHaveBeenCalledWith(0);
      expect(existsSync(socketDir)).toBe(false);
      expect(existsSync(dir)).toBe(true); // the profile's own directory stays
    });

    it('a fallback directory that holds anything else stays, with what it holds', async () => {
      const { host, supervisor, socketDir } = await fallback();
      writeFileSync(join(socketDir, 'other'), '');
      await supervisor.stop('exit');
      expect(host.exit).toHaveBeenCalledWith(0);
      expect(readdirSync(socketDir)).toEqual(['other']);
    });

    it('a fatal exit keeps the fallback directory, as it keeps the lock', async () => {
      const { supervisor, socketDir } = await fallback();
      await supervisor.stop('fatal', 1);
      expect(existsSync(socketDir)).toBe(true);
    });
  });

  it('a socket that cannot be created is fatal: exit 1 with the reason logged', async () => {
    const host = harness();
    mkdirSync(dir, { mode: 0o700 });
    mkdirSync(join(dir, 'host.sock')); // a directory where the socket must go
    writeFileSync(join(dir, 'host.sock', 'keep'), '');
    expect(await host.start()).toBeNull();
    expect(host.exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(host.lines.some((line) => line.includes('cannot listen'))).toBe(true);
  });

  // P5 O2 M3 (acceptance 9): the socket path is never replaced when it is not this uid's own socket
  it('refuses a symlink at the socket path, naming the path, and leaves it in place', async () => {
    const host = harness();
    mkdirSync(dir, { mode: 0o700 });
    const elsewhere = join(root, 'elsewhere.sock');
    writeFileSync(elsewhere, 'not ours');
    const socketPath = join(dir, 'host.sock');
    symlinkSync(elsewhere, socketPath);
    expect(await host.start()).toBeNull();
    expect(host.exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(host.lines).toContain(`cannot listen on ${socketPath}: ${socketPath} is a symlink`);
    expect(lstatSync(socketPath).isSymbolicLink()).toBe(true);
    expect(readFileSync(elsewhere, 'utf8')).toBe('not ours');
  });

  // The clocks are the engine host's (supervision.ts); the entry tells it when it serves, who connects and what the
  // client asks, and hands it the exit order.
  describe('the supervisor’s life', () => {
    it('is told once it serves (its identity) and of each client; the exit it is handed runs the exit order with that reason', async () => {
      const host = harness();
      expect(host.life.started).not.toHaveBeenCalled();
      await host.start();
      const lock = readLock(dir)!;
      expect(host.life.started).toHaveBeenCalledExactlyOnceWith(
        { pid: process.pid, startedAt: lock.startedAt, buildId: lock.buildId, protocol: SOCKET_PROTOCOL, wire: wireFingerprint(), socketPath: lock.socketPath, logPath: join(dir, 'host.log') },
        expect.any(Function),
      );
      const client = await connect();
      await client.next();
      await until(() => host.life.clientChanged.mock.calls.length === 1);
      expect(host.life.clientChanged).toHaveBeenLastCalledWith(true);
      client.send({ t: 'exit', when: 'idle' });
      await until(() => host.life.exitAsked.mock.calls.length === 1);
      expect(host.life.exitAsked).toHaveBeenCalledWith('idle', { refused: false, capabilities: [] });
      expect(host.exit).not.toHaveBeenCalled();
      client.socket.destroy();
      await until(() => host.life.clientChanged.mock.calls.length === 2);
      expect(host.life.clientChanged).toHaveBeenLastCalledWith(false);
      host.leave('idle');
      await until(() => host.exit.mock.calls.length === 1);
      expect(host.exit).toHaveBeenCalledWith(0);
      expect(host.lines.some((line) => line.includes('exiting (idle)'))).toBe(true);
      expect(existsSync(join(dir, 'host.lock'))).toBe(false);
    });

    it('a start that never served tells its life nothing', async () => {
      const host = harness();
      expect(await host.start(() => true)).toBeNull();
      expect(host.life.started).not.toHaveBeenCalled();
    });

    // the engine host's Supervision over the socket: host.stopAll's answer reaches the client before the exit order closes it
    it('host.stopAll answers the client, then the supervisor exits as stopAll', async () => {
      const rows: { lifecycle: 'ready' | 'exited'; status: () => { holder: null } }[] = [{ lifecycle: 'ready', status: () => ({ holder: null }) /* P5 O16 M2 */ }];
      let supervision!: Supervision;
      const host = harness({
        life: { started: (identity, exit) => supervision.started(identity, exit), clientChanged: (connected) => supervision.clientChanged(connected), exitAsked: (when, from) => supervision.exitAsked(when, from), orphansSwept: (killed) => supervision.orphansSwept(killed) },
      });
      await host.start(undefined, (on, emit, client) => {
        supervision = new Supervision({
          mode: 'detached', identity: { pid: process.pid, startedAt: 'now', buildId: 'b', protocol: SOCKET_PROTOCOL, wire: 'w', socketPath: null, logPath: null },
          table: { list: () => rows, onChange: () => () => {}, onRowsChanged: () => () => {}, setIdleRelease: () => {}, setInterest: () => {} } as never, role: 'laptop',
          plugins: { busy: () => false, onIdle: () => () => {}, onBusy: () => () => {} },
          shutdown: async () => {
            for (const row of rows) row.lifecycle = 'exited';
            return { stopped: 1, forced: 0 };
          },
          emit: (status) => emit('host.supervisorStatus', status),
          log: () => {},
        });
        supervision.register(on, client);
      });
      const client = await connect();
      await client.next();
      client.send({ t: 'req', id: 's1', name: 'host.stopAll', input: { graceMs: 0 } });
      expect(await client.next((line) => (line as { t: string }).t === 'res')).toEqual({ t: 'res', id: 's1', ok: true, value: { stopped: 1, forced: 0 } });
      await client.closed;
      await until(() => host.exit.mock.calls.length === 1);
      expect(host.exit).toHaveBeenCalledWith(0);
      expect(host.lines.some((line) => line.includes('exiting (stopAll)'))).toBe(true);
      expect(existsSync(join(dir, 'host.lock'))).toBe(false);
    });

    // P5 O16 M3b (D11): a refused link's one exit carries what its hello listed, so Supervision arms the drain for a
    // client that adopts through its successor
    it('tells its life an exit from a refused link, with the capabilities that hello listed', async () => {
      const host = harness();
      await host.start();
      const lock = readLock(dir)!;
      const client = await connectLines(lock.socketPath);
      clients.push(client);
      client.send({ t: 'hello', protocol: SOCKET_PROTOCOL + 1, token: readFileSync(join(dir, 'host.token'), 'utf8'), capabilities: ['host.holder'] });
      expect(await client.next()).toMatchObject({ t: 'refuse', reason: 'protocol' });
      client.send({ t: 'exit', when: 'idle' });
      await until(() => host.life.exitAsked.mock.calls.length === 1);
      expect(host.life.exitAsked).toHaveBeenCalledWith('idle', { refused: true, capabilities: ['host.holder'] });
    });

    // P5 O16 M3c: the e2e's stand-in for an engine host from before O16 (MAWS_E2E_HOST_WITHOUT_HOLDER, under MAWS_E2E
    // only): its welcome lists no host.holder, and a refused link's exit reaches its life as a hello that listed none
    it('stands in for a host without host.holder under the e2e seam alone', async () => {
      const host = harness({ env: { MAWS_E2E: '1', MAWS_E2E_HOST_WITHOUT_HOLDER: '1' } });
      await host.start();
      const welcomed = await connect(['host.holder']);
      expect(await welcomed.next()).toMatchObject({ t: 'welcome', capabilities: ['socket.ptyFrames', 'host.attachment', 'host.render', 'host.connectors', 'host.browserWork', 'host.followOwners', 'engine.route-machine', 'engine.mawsTools', 'engine.provisionalWindow', 'engine.prestart', 'engine.questionSheet', 'engine.turnBoundStop', 'engine.requestBoundAnswer', 'host.sessionFacts'] }); // P5 O17 M7: the stand-in drops host.holder alone; this build serves host.browserWork (P5 O7 M8: and host.followOwners; P5 O7 M9: engine.route-machine)
      welcomed.socket.destroy();
      const lock = readLock(dir)!;
      const client = await connectLines(lock.socketPath);
      clients.push(client);
      client.send({ t: 'hello', protocol: SOCKET_PROTOCOL + 1, token: readFileSync(join(dir, 'host.token'), 'utf8'), capabilities: ['host.holder', 'socket.ptyFrames'] });
      expect(await client.next()).toMatchObject({ t: 'refuse', reason: 'protocol' });
      client.send({ t: 'exit', when: 'idle' });
      await until(() => host.life.exitAsked.mock.calls.length === 1);
      expect(host.life.exitAsked).toHaveBeenCalledWith('idle', { refused: true, capabilities: ['socket.ptyFrames'] });
    });

    it('lists host.holder whatever the seam says outside MAWS_E2E', async () => {
      const host = harness({ env: { MAWS_E2E_HOST_WITHOUT_HOLDER: '1' } });
      await host.start();
      const client = await connect();
      expect(await client.next()).toMatchObject({ t: 'welcome', capabilities: expect.arrayContaining(['host.holder']) });
    });

    // P5 O16 M3b: the exit order stops every row only at a stop-all; any other reason (SIGTERM included) detaches
    it('runs the shutdown in stop mode for a stop-all and in detach mode for every other reason', async () => {
      const stopAll = harness();
      await stopAll.start();
      stopAll.leave('stopAll');
      await until(() => stopAll.exit.mock.calls.length === 1);
      expect(stopAll.shutdown).toHaveBeenCalledExactlyOnceWith(3_000, 'stop');
      for (const supervisor of running.splice(0)) await supervisor.stop('exit');
      const signalled = harness();
      const supervisor = (await signalled.start())!;
      await supervisor.stop('signal');
      expect(signalled.shutdown).toHaveBeenCalledExactlyOnceWith(3_000, 'detach');
    });

    // P5 O16 panel fix (scalpel-4#3): the quit's stop after a quiet close (detached-transport.ts `stopUnserved`) writes a
    // stop request naming this host before its SIGTERM, so that signal stops every row as a stop-all does; a request
    // naming another process (another pid, or another start of this pid) is stale: removed, and the signal detaches
    describe('a SIGTERM with a stop request', () => {
      type Self = { pid: number; procStart: string };
      const signalWith = async (request: ((self: Self) => Self) | null) => {
        const host = harness();
        const supervisor = (await host.start())!;
        const lock = readLock(dir)!;
        if (request) requestStop(dir, request({ pid: lock.pid, procStart: lock.procStart }));
        await supervisor.stop('signal');
        return { host, left: existsSync(join(dir, SUPERVISOR_FILES.stopRequest)) };
      };

      it('naming this host: the shutdown stops every row, and the request is taken', async () => {
        const { host, left } = await signalWith((self) => self);
        expect(host.shutdown).toHaveBeenCalledExactlyOnceWith(3_000, 'stop');
        expect(left).toBe(false);
      });

      it('naming another pid or another start: ignored and removed, the shutdown detaches', async () => {
        for (const stale of [(self: Self) => ({ ...self, pid: self.pid + 1 }), (self: Self) => ({ ...self, procStart: `${self.procStart} earlier` })]) {
          const { host, left } = await signalWith(stale);
          expect(host.shutdown).toHaveBeenCalledExactlyOnceWith(3_000, 'detach');
          expect(left).toBe(false);
        }
      });

      it('none: the shutdown detaches', async () => {
        const { host, left } = await signalWith(null);
        expect(host.shutdown).toHaveBeenCalledExactlyOnceWith(3_000, 'detach');
        expect(left).toBe(false);
      });
    });
  });

  it('leaves nothing but its own files in the directory', async () => {
    const host = harness();
    await host.start();
    expect(readdirSync(dir).sort()).toEqual(['host.lock', 'host.sock', 'host.token']);
    await until(() => host.life.orphansSwept.mock.calls.length === 1);
    host.life.orphansSwept.mock.calls[0]![1]([]); // the table records its (empty) live rows once the sweep ended
    expect(readdirSync(dir).sort()).toEqual(['host.lock', 'host.sock', 'host.token', 'live.json']);
  });

  // Task 2.5: the shell capture is cached per process; a supervisor outlives the app, so a welcomed client (the owner
  // back) drops it and the next launch captures the shell again
  it('drops the cached shell capture when a client is welcomed, not before', async () => {
    const host = harness();
    await host.start();
    vi.mocked(invalidateShellEnvironment).mockClear();
    const stranger = await connectLines(readLock(dir)!.socketPath); // a connection whose token does not check out is never a client
    clients.push(stranger);
    stranger.send({ t: 'hello', protocol: SOCKET_PROTOCOL, token: 'not the token', minor: WIRE_MINOR, build: buildIdOf(modulePath), capabilities: [], appPid: 1 });
    expect(await stranger.next()).toMatchObject({ t: 'refuse', reason: 'token' });
    await stranger.closed;
    expect(invalidateShellEnvironment).not.toHaveBeenCalled();
    expect(host.life.clientChanged).not.toHaveBeenCalled();
    const client = await connect();
    await client.next();
    await until(() => host.life.clientChanged.mock.calls.length === 1);
    expect(invalidateShellEnvironment).toHaveBeenCalledOnce();
    client.socket.destroy();
    await until(() => host.life.clientChanged.mock.calls.length === 2);
    expect(invalidateShellEnvironment).toHaveBeenCalledOnce(); // a client leaving changes nothing
  });

  // P5 O3-D M3 (Interfaces §D): a client that declared host.attachment (`mawsd`, whose connection outlives every app)
  // says the owner is back by {attached: true}, not by its welcome; the recapture follows the signal
  it('drops the cached shell capture at a declaring client’s {attached: true}, not at its welcome', async () => {
    const host = harness();
    await host.start(undefined, (on, _emit, client) => {
      on('engine.ping', async () => ({ pid: process.pid, uptimeMs: 1, hostVersion: 'test' }));
      registerAttachment(on, client);
    });
    vi.mocked(invalidateShellEnvironment).mockClear();
    const client = await connect([ATTACHMENT_CAPABILITY]);
    expect(await client.next()).toMatchObject({ t: 'welcome', capabilities: expect.arrayContaining([ATTACHMENT_CAPABILITY]) });
    await until(() => host.life.clientChanged.mock.calls.length === 1);
    expect(invalidateShellEnvironment).not.toHaveBeenCalled();
    client.send({ t: 'ready' });
    client.send({ t: 'req', id: 'a1', name: 'host.attachment', input: { attached: true } });
    expect(await client.next((line) => (line as { t: string }).t === 'res')).toMatchObject({ id: 'a1', ok: true });
    expect(invalidateShellEnvironment).toHaveBeenCalledOnce();
    client.send({ t: 'req', id: 'a2', name: 'host.attachment', input: { attached: false } });
    expect(await client.next((line) => (line as { id?: string }).id === 'a2')).toMatchObject({ ok: true });
    expect(invalidateShellEnvironment).toHaveBeenCalledOnce();
  });

  it('host.attachment from a client that did not declare it answers internal', async () => {
    const host = harness();
    await host.start(undefined, (on, _emit, client) => {
      on('engine.ping', async () => ({ pid: process.pid, uptimeMs: 1, hostVersion: 'test' }));
      registerAttachment(on, client);
    });
    const client = await connect();
    await client.next();
    client.send({ t: 'req', id: 'a1', name: 'host.attachment', input: { attached: true } });
    expect(await client.next((line) => (line as { t: string }).t === 'res')).toMatchObject({ id: 'a1', ok: false, error: { code: 'internal' } });
  });

  // Task 2.5 (§Design 1 "The orphan ledger and sweep"): after listen, the engines a dead predecessor left are stopped,
  // the count goes to the supervisor's status, and only then does the table record this supervisor's own ledger
  describe('the orphan sweep', () => {
    const children: ChildProcess[] = [];
    afterEach(() => {
      for (const child of children.splice(0)) {
        try {
          process.kill(-child.pid!, 'SIGKILL');
        } catch {
          // already gone
        }
      }
    });

    it('stops the engines a dead predecessor’s ledger names, then hands the count and its own ledger’s writer to its life', async () => {
      const child = spawn('/bin/sh', ['-c', 'echo up; exec sleep 30'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
      children.push(child);
      await new Promise((resolve) => child.stdout!.once('data', resolve));
      const orphan = { appSessionId: 'app-orphan', pid: child.pid!, procStart: procStartOf(child.pid!)!, launchId: 'L-old', holderId: null };
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeLive(dir, { pid: 999_999, procStart: 'gone' }, [orphan]);
      const host = harness();
      await host.start();
      await until(() => host.life.orphansSwept.mock.calls.length === 1);
      const [killed, recordLive] = host.life.orphansSwept.mock.calls[0]!;
      expect(killed).toBe(1);
      await until(() => !isAlive(child.pid!));
      expect(host.lines.some((line) => line.includes('orphan app-orphan') && line.includes('SIGTERM'))).toBe(true);
      expect(readLive(dir)?.owner.pid).toBe(999_999); // nothing written over the predecessor's until the table records
      const row = { appSessionId: 'app-1', pid: 4242, procStart: 'T', launchId: 'L1', holderId: null };
      recordLive([row]);
      expect(readLive(dir)).toEqual({ owner: { pid: process.pid, procStart: readLock(dir)!.procStart }, rows: [row] });
    });

    it('a ledger whose owner is alive is left alone and swept of nothing', async () => {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const living = { pid: process.pid, procStart: 'this test process, as a predecessor' };
      vi.mocked(procStartOf).mockReturnValue(null); // an unreadable start time never makes a live owner dead
      try {
        writeLive(dir, living, [{ appSessionId: 'app-x', pid: process.pid, procStart: 'x', launchId: 'L', holderId: null }]);
        const host = harness();
        await host.start();
        await until(() => host.life.orphansSwept.mock.calls.length === 1);
        expect(host.life.orphansSwept.mock.calls[0]![0]).toBe(0);
        expect(host.lines.some((line) => line.includes('sweep skipped'))).toBe(true);
      } finally {
        vi.mocked(procStartOf).mockReset();
      }
    });

    it('records nothing when the exit order began during the sweep', async () => {
      const child = spawn('/bin/sh', ['-c', 'echo up; exec sleep 30'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
      children.push(child);
      await new Promise((resolve) => child.stdout!.once('data', resolve));
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeLive(dir, { pid: 999_999, procStart: 'gone' }, [{ appSessionId: 'app-orphan', pid: child.pid!, procStart: procStartOf(child.pid!)!, launchId: 'L-old', holderId: null }]);
      const host = harness();
      const supervisor = (await host.start())!; // the sweep has sent its SIGTERM and waits for the orphan's end
      await supervisor.stop('exit');
      await until(() => !isAlive(child.pid!));
      await until(() => host.lines.some((line) => line.includes('orphan sweep: 1 engine(s)')));
      await new Promise((resolve) => setImmediate(resolve));
      expect(host.life.orphansSwept).not.toHaveBeenCalled();
    });
  });
});

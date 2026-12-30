// The pty host's socket mode (P5 O2 M4; docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md): over a real Unix socket and
// the real pty table (real node-pty, over a scratch shell home), a live pty counts in the welcome and `exit now` ends it
// through its ladder. The lock, the token, the refusals and the pty frames are the shared socket host's
// (@shared/host/socket-server.test.ts, engine-host/detached.test.ts).
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostRegister } from '@shared/host/runtime';
import type { SocketHost } from '@shared/host/socket-host';
import { SocketPort } from '@shared/host/socket-port';
import { PTY_FRAMES_CAPABILITY, SOCKET_PROTOCOL, splitLines } from '@shared/host/socket-protocol';
import { WIRE_MINOR } from '@shared/ipc/wire';
import { writeScratchShellHome } from '../../test/support/shell-home';
import { buildIdOf, isAlive } from '../engine-host/supervisor-files';
import { anchorOf } from '../services/index/anchor';
import { startPtyHost } from './detached';
import { terminalEnvironment } from './env';
import { PTY_HOST_FILES, ptyHostSocketPath } from './files';
import { createPtyTable, type PtyTable } from './table';

vi.setConfig({ testTimeout: 20_000 }); // real shells, as table.test.ts waits on them
const until = (check: () => boolean, timeout = 15_000) => vi.waitFor(() => expect(check()).toBe(true), { timeout, interval: 10 });
const SHELL_HOME = writeScratchShellHome(mkdtempSync(join(tmpdir(), 'maws-ptyd-home-')));
const ENVIRONMENT = terminalEnvironment({ ...process.env, HOME: SHELL_HOME.dir, ...SHELL_HOME.env }, { appVersion: '9.9.9' });
afterAll(() => rmSync(SHELL_HOME.dir, { recursive: true, force: true }));

let root: string;
let dir: string;
let modulePath: string;
const hosts: SocketHost[] = [];
const sockets: Socket[] = [];
let started: PtyTable;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-ptyd-'));
  dir = join(root, 'pty-host');
  modulePath = join(root, 'pty-host.js');
  writeFileSync(modulePath, '// the pty host bundle');
});

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  for (const host of hosts.splice(0)) await host.stop('exit');
  rmSync(root, { recursive: true, force: true });
});

// One pty host in this process, its table the real one.
async function start() {
  const exit = vi.fn<(code: number) => void>();
  let table: PtyTable | null = null;
  const register: HostRegister = (on, emit) => {
    const ptys = createPtyTable({ emit, environment: Promise.resolve(ENVIRONMENT) });
    table = ptys;
    on('pty.spawn', (input) => ptys.spawn(input));
    on('pty.list', async () => ptys.list());
    started = ptys;
  };
  const host = await startPtyHost('test', register, { dir, modulePath, log: () => {}, table: () => table! }, { exit });
  if (host) hosts.push(host);
  return { exit };
}

// A client's connection: the welcome, and then a SocketPort reading the envelope.
async function connect() {
  const socket = createConnection(ptyHostSocketPath(dir));
  sockets.push(socket);
  await new Promise((resolve) => socket.once('connect', resolve));
  const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()));
  const token = readFileSync(join(dir, PTY_HOST_FILES.token), 'utf8');
  const answered = new Promise<{ welcome: unknown; leftover: Buffer }>((resolve) => {
    let welcome: unknown = null;
    const splitter = splitLines((line) => ((welcome = JSON.parse(line)), 'stop'), () => {});
    socket.on('data', function onData(chunk: Buffer) {
      splitter.push(chunk);
      if (welcome === null) return;
      socket.off('data', onData);
      resolve({ welcome, leftover: splitter.rest() });
    });
  });
  socket.write(`${JSON.stringify({ t: 'hello', protocol: SOCKET_PROTOCOL, token, minor: WIRE_MINOR, build: buildIdOf(modulePath), capabilities: [PTY_FRAMES_CAPABILITY], appPid: 4321 })}\n`);
  const { welcome, leftover } = await answered;
  const port = new SocketPort(socket, leftover, { log: () => {} });
  const messages: Record<string, unknown>[] = [];
  port.on('message', ({ data }) => void messages.push(data as Record<string, unknown>));
  port.start();
  let ids = 0;
  const request = async (name: string, input: unknown) => {
    const id = `r${++ids}`;
    port.postMessage({ t: 'req', id, name, input });
    await until(() => messages.some((m) => m.t === 'res' && m.id === id));
    return messages.find((m) => m.t === 'res' && m.id === id) as { ok: boolean; value?: unknown };
  };
  return { closed, welcome, port, messages, request };
}

describe('the pty host in socket mode', () => {
  it('exit now ends a live pty through its ladder, then removes its socket and lock and exits 0', async () => {
    const pty = await start();
    const client = await connect();
    client.port.postMessage({ t: 'ready' });
    const spawned = await client.request('pty.spawn', { appSessionId: 'app-1', label: 't1', cwd: '/tmp', cols: 80, rows: 24, shell: '/bin/sh', args: ['-c', 'sleep 30'] });
    const { ptyId, pid } = spawned.value as { ptyId: string; pid: number };
    expect(isAlive(pid)).toBe(true);
    const welcomed = await connect(); // a live pty counts in a welcome (this one replaces the first client)
    expect(welcomed.welcome).toMatchObject({ liveSessions: 1, rows: 1 });
    welcomed.port.postMessage({ t: 'ready' });
    welcomed.port.postMessage({ t: 'exit', when: 'now' });
    await until(() => pty.exit.mock.calls.length === 1);
    expect(pty.exit).toHaveBeenCalledWith(0);
    expect(isAlive(pid)).toBe(false);
    await welcomed.closed; // what the host sent before it exited is read by the time its connection closes
    expect(welcomed.messages).toContainEqual({ t: 'evt', name: 'pty.exit', payload: { ptyId, exitCode: 0, signal: 1 } }); // SIGHUP, the ladder's first rung
    expect(existsSync(join(dir, 'host.lock'))).toBe(false);
    expect(existsSync(join(dir, 'host.sock'))).toBe(false);
  });

  it('counts a terminal opened before a chat, so an update never takes a host that runs one for empty', async () => {
    await start();
    const path = realpathSync.native(root);
    const opened = await started.spawnIn({ chat: 'chat-before', label: 't1', cols: 80, rows: 24, folder: { path, anchor: anchorOf(lstatSync(path, { bigint: true })) } });
    expect(opened).toMatchObject({ status: 'started' });
    expect((await connect()).welcome).toMatchObject({ liveSessions: 1, rows: 1 });
  });

  it('counts one still entering its folder, which no list has', async () => {
    await start();
    const path = realpathSync.native(root);
    const opening = started.spawnIn({ chat: 'chat-before', label: 't1', cols: 80, rows: 24, folder: { path, anchor: anchorOf(lstatSync(path, { bigint: true })) } });
    while (started.starting() === 0) await new Promise((resolve) => setImmediate(resolve)); // every turn of the loop, so before anything the shell writes is read
    expect(started.all().ptys).toEqual([]);
    expect((await connect()).welcome).toMatchObject({ liveSessions: 1 });
    await opening;
  });
});

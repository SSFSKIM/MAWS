import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  authorizePeer,
  descends,
  judgePeer,
  loadPeerAddon,
  PEER_AUTH_VERSION,
  peerAddonPath,
  rootOf,
  socketFd,
  type PeerAddon,
  type ProcessRoot,
} from './peer';

// The peer identity addon and its policy (cua docs/doperpowers/specs/2026-10-09-maws-socket-peer-auth-design.md, M1;
// Acceptance 1 and 2). The first half drives the committed prebuild against real processes and a real socket; the
// second drives the policy with doubles of the addon.

// The SHA-256 of native/peer-auth/peer-auth.c, pinned identically in cua's test/chrome-peer.test.mjs: a change to the
// source in one repository fails here until both copies match again (native/peer-auth/README.md).
const PEER_AUTH_SOURCE_SHA256 = '5c94d2b4606c66a09b5011f29ce0d6915101fdc0533d01163957304af3c16483';

const appRoot = process.cwd(); // vitest runs from the repository root
const uid = process.getuid!();

// macOS: the committed peer identity addon is a darwin-arm64 prebuild, loaded only on Apple silicon macOS.
describe.skipIf(process.platform !== 'darwin')('the addon (the committed prebuild, real processes)', () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  const addon = (): PeerAddon => {
    const loaded = loadPeerAddon(peerAddonPath({ packaged: false, resourcesPath: '/nowhere', appRoot }));
    expect(loaded).not.toBeNull();
    return loaded!;
  };

  // A listening socket in a scratch directory and a connector script that holds its connection until the server
  // closes it (so an orphaned connector never outlives the test).
  async function listening(): Promise<{ path: string; connector: string; accepted: () => Promise<Socket> }> {
    const dir = mkdtempSync('/tmp/mpeer-');
    const path = join(dir, 's.sock');
    const connector = join(dir, 'connector.cjs');
    writeFileSync(
      connector,
      "const s = require('node:net').connect(process.argv[2]); s.on('close', () => process.exit(0)); s.on('error', () => process.exit(1)); setTimeout(() => process.exit(2), 20000);\n",
    );
    const waiting: ((socket: Socket) => void)[] = [];
    const sockets: Socket[] = [];
    const server: Server = createServer({ pauseOnConnect: true }, (socket) => {
      sockets.push(socket);
      waiting.shift()?.(socket);
    });
    await new Promise<void>((resolve) => server.listen(path, resolve));
    cleanups.push(() => {
      for (const socket of sockets) socket.destroy();
      server.close();
      rmSync(dir, { recursive: true, force: true });
    });
    return { path, connector, accepted: () => new Promise((resolve) => waiting.push(resolve)) };
  }

  function child(command: string, args: string[]): ChildProcess {
    const spawned = spawn(command, args, { stdio: 'ignore' });
    cleanups.push(() => spawned.kill());
    return spawned;
  }

  it('reports a connecting child: its pid and our uid, its parent and a stable start; it descends from the test process', async () => {
    const peerAuth = addon();
    const { path, connector, accepted } = await listening();
    const connecting = child(process.execPath, [connector, path]);
    const socket = await accepted();
    const fd = socketFd(socket);
    expect(fd).toEqual(expect.any(Number));
    expect(peerAuth.peer(fd!)).toEqual({ pid: connecting.pid, uid });
    const first = peerAuth.process(connecting.pid!);
    expect(first?.ppid).toBe(process.pid);
    expect(peerAuth.process(connecting.pid!)?.start).toBe(first?.start);
    const root = rootOf(process.pid, peerAuth)!;
    expect(root.pid).toBe(process.pid);
    expect(descends(connecting.pid!, [root], peerAuth.process)).toBe(true);
    expect(authorizePeer(fd, [root], { addon: peerAuth, now: Date.now(), uid })).toBeNull();
  });

  it('refuses a connector reparented to launchd: it does not descend from the test process', async () => {
    const peerAuth = addon();
    const { path, connector, accepted } = await listening();
    const orphaning = child('/bin/sh', ['-c', `("${process.execPath}" "${connector}" "${path}" &)`]);
    const socket = await accepted();
    const { pid } = peerAuth.peer(socketFd(socket)!);
    expect(pid).not.toBe(orphaning.pid);
    expect(peerAuth.process(pid)?.ppid).toBe(1);
    const root = rootOf(process.pid, peerAuth)!;
    expect(descends(pid, [root], peerAuth.process)).toBe(false);
    expect(authorizePeer(socketFd(socket), [root], { addon: peerAuth, now: Date.now(), uid })).toEqual({ reason: 'not_descendant', pid });
  });

  it('is the version the loader pins, built from the source both repositories carry', () => {
    expect(addon().version).toBe(PEER_AUTH_VERSION);
    const source = readFileSync(join(appRoot, 'native', 'peer-auth', 'peer-auth.c'));
    expect(createHash('sha256').update(source).digest('hex')).toBe(PEER_AUTH_SOURCE_SHA256);
  });
});

// A process table of doubles: pid → { ppid, start }; `peerPids` answers successive peer() reads.
function fakeAddon(table: Record<number, { ppid: number; start: number }>, peerPids: number[], peerUid = uid): PeerAddon & { reads: number } {
  const fake = {
    reads: 0,
    version: PEER_AUTH_VERSION,
    peer(fd: number) {
      if (fd !== 7) throw new Error('getsockopt(LOCAL_PEERPID): Bad file descriptor');
      const pid = peerPids[Math.min(fake.reads, peerPids.length - 1)]!;
      fake.reads += 1;
      return { pid, uid: peerUid };
    },
    process: (pid: number) => table[pid] ?? null,
  };
  return fake;
}

describe('the policy (doubles)', () => {
  const ACCEPT = 6; // ms since the epoch; every start in the tables is earlier (in µs)
  const table = { 100: { ppid: 50, start: 400 }, 50: { ppid: 10, start: 300 }, 10: { ppid: 1, start: 200 }, 60: { ppid: 1, start: 250 } };
  const root: ProcessRoot = { pid: 10, start: 200 };

  it('accepts a descendant of a live root, and the root process itself', () => {
    expect(authorizePeer(7, [root], { addon: fakeAddon(table, [100]), now: ACCEPT, uid })).toBeNull();
    expect(authorizePeer(7, [root], { addon: fakeAddon(table, [10]), now: ACCEPT, uid })).toBeNull();
  });

  it('refuses for the first of the five reasons, in order', () => {
    const stranger = fakeAddon(table, [60], uid + 1);
    expect(authorizePeer(undefined, [], { addon: null, now: ACCEPT, uid })).toEqual({ reason: 'module_unavailable', pid: null });
    expect(authorizePeer(undefined, [], { addon: stranger, now: ACCEPT, uid })).toEqual({ reason: 'peer_unavailable', pid: null });
    expect(authorizePeer(8, [], { addon: stranger, now: ACCEPT, uid })).toEqual({ reason: 'peer_unavailable', pid: null });
    expect(authorizePeer(7, [], { addon: stranger, now: ACCEPT, uid })).toEqual({ reason: 'uid_mismatch', pid: 60 });
    expect(authorizePeer(7, [], { addon: fakeAddon(table, [60]), now: ACCEPT, uid })).toEqual({ reason: 'no_root', pid: 60 });
    expect(authorizePeer(7, [root], { addon: fakeAddon(table, [60]), now: ACCEPT, uid })).toEqual({ reason: 'not_descendant', pid: 60 });
  });

  it('matches nothing to a dead root (its pid now names a process with another start)', () => {
    const dead: ProcessRoot = { pid: 10, start: 199 };
    expect(descends(100, [dead], (pid) => table[pid as keyof typeof table] ?? null)).toBe(false);
    expect(authorizePeer(7, [dead], { addon: fakeAddon(table, [100]), now: ACCEPT, uid })).toEqual({ reason: 'no_root', pid: 100 });
    expect(authorizePeer(7, [dead, { pid: 60, start: 250 }], { addon: fakeAddon(table, [100]), now: ACCEPT, uid })).toEqual({ reason: 'not_descendant', pid: 100 });
  });

  it('refuses when the peer pid read again after the walk has changed (the descriptor moved)', () => {
    const moved = fakeAddon(table, [100, 60]);
    expect(authorizePeer(7, [root], { addon: moved, now: ACCEPT, uid })).toEqual({ reason: 'not_descendant', pid: 100 });
    expect(moved.reads).toBe(2);
  });

  it('refuses a peer whose process started after the accept (the connector is gone and its pid reused)', () => {
    const reused = { ...table, 100: { ppid: 50, start: ACCEPT * 1000 + 1 } };
    expect(authorizePeer(7, [root], { addon: fakeAddon(reused, [100]), now: ACCEPT, uid })).toEqual({ reason: 'not_descendant', pid: 100 });
    const atAccept = { ...table, 100: { ppid: 50, start: ACCEPT * 1000 } };
    expect(authorizePeer(7, [root], { addon: fakeAddon(atAccept, [100]), now: ACCEPT, uid })).toBeNull();
  });
});

// P5 O5 M5 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, Interfaces §H): on the daemon shape `mawsd` checks the
// engine's peer and relays the connection from its own process, so the app's socket sees the daemon as its peer. It is
// admitted by its exact instance (pid and kernel start), never as an ancestry root: every engine on the machine descends
// from the daemon (it spawns the engine host, which spawns the engines).
describe('the relay peer (doubles)', () => {
  const ACCEPT = 6;
  // the daemon (20) under launchd, its engine host (30), two sessions' engines (40, 50) and A's connector (41)
  const table = { 20: { ppid: 1, start: 220 }, 30: { ppid: 20, start: 230 }, 40: { ppid: 30, start: 240 }, 41: { ppid: 40, start: 241 }, 50: { ppid: 30, start: 250 } };
  const relay: ProcessRoot = { pid: 20, start: 220 };
  const engineA: ProcessRoot = { pid: 40, start: 240 };
  const engineB: ProcessRoot = { pid: 50, start: 250 };

  it('refuses the relay\'s pid when the descriptor moved during the check, and another user at the daemon\'s pid', () => {
    expect(authorizePeer(7, [], { addon: fakeAddon(table, [20, 41]), now: ACCEPT, uid, relay })).toEqual({ reason: 'not_descendant', pid: 20 });
    expect(authorizePeer(7, [], { addon: fakeAddon(table, [20], uid + 1), now: ACCEPT, uid, relay })).toEqual({ reason: 'uid_mismatch', pid: 20 });
  });

  // a socket accepted before the daemon started was another process's, whose pid the daemon now holds: its buffered
  // requests are not the daemon's (panel scalpel-1#3)
  it('refuses the daemon\'s exact instance when it started after the socket was accepted', () => {
    const later = { ...table, 20: { ppid: 1, start: ACCEPT * 1000 + 1 } };
    const reborn: ProcessRoot = { pid: 20, start: ACCEPT * 1000 + 1 };
    expect(authorizePeer(7, [], { addon: fakeAddon(later, [20]), now: ACCEPT, uid, relay: reborn })).toEqual({ reason: 'not_descendant', pid: 20 });
    expect(authorizePeer(7, [engineA], { addon: fakeAddon(later, [20]), now: ACCEPT, uid, relay: reborn })).toEqual({ reason: 'not_descendant', pid: 20 });
    expect(authorizePeer(7, [], { addon: fakeAddon(later, [20]), now: ACCEPT + 1, uid, relay: reborn })).toBeNull(); // accepted after it started
  });

  // the admission carries what let the peer in, so a caller never walks the tree again for it
  it('names what admitted the peer: the relay, or the nearest root it descends from (the object passed)', () => {
    const daemonAsRoot: ProcessRoot = { pid: 20, start: 220 };
    expect(judgePeer(7, [], { addon: fakeAddon(table, [20]), now: ACCEPT, uid, relay })).toEqual({ via: 'relay' });
    const admitted = judgePeer(7, [daemonAsRoot, engineA], { addon: fakeAddon(table, [41]), now: ACCEPT, uid });
    expect(admitted).toEqual({ via: 'root', root: engineA });
    expect('root' in admitted && admitted.root).toBe(engineA);
    expect(judgePeer(7, [engineB], { addon: fakeAddon(table, [41]), now: ACCEPT, uid })).toEqual({ reason: 'not_descendant', pid: 41 });
  });
});

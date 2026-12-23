import { connect, type Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectFakeHost } from '../../../../test/support/cua-fake-host';
import { PEER_AUTH_VERSION, PEER_ROOT_WAIT_MS, type PeerAddon } from './peer';
import { A, harness, takeDown, tracked } from './server.fake';

// Who may connect to a session's socket (cua docs/doperpowers/specs/2026-10-09-maws-socket-peer-auth-design.md, M2;
// Acceptance 3): every accepted socket is held unread until its peer is judged, waits a bounded while for the session's
// engine to become known, and is destroyed unread when refused. The peer's identity comes from a double of the addon
// (one fixed peer pid per case, a process table of three), over real sockets; the server-side sockets are seen through
// `node:net`'s createServer, wrapped to keep each accepted socket.

const accepted = vi.hoisted(() => [] as import('node:net').Socket[]);
vi.mock('node:net', async (importOriginal) => {
  const net = await importOriginal<typeof import('node:net')>();
  const createServer = ((...args: Parameters<typeof net.createServer>) => {
    const server = net.createServer(...args);
    server.prependListener('connection', (socket) => void accepted.push(socket));
    return server;
  }) as typeof net.createServer;
  return { ...net, createServer, default: { ...net, createServer } };
});

afterEach(async () => {
  await takeDown();
  accepted.length = 0;
});

const ENGINE = 5000; // the session's engine
const CHILD = 5001; // its cua serve
const STRANGER = 6000; // a Terminal's nc, under launchd
const DAEMON = 4000; // the attached mawsd (P5 O5 M5), the engine's ancestor through its engine host
const ENGINE_HOST = 4500;
const NEXT_DAEMON = 4001; // a mawsd that replaced it
const NEXT_ENGINE = 5100; // an engine that replaced the session's
const MACHINE_FD = 901; // the app's machine.sock connection: its peer is the daemon actually attached
const uid = process.getuid!();

// `onPeer` runs at each read of a socket's peer (other than the machine link's), before it answers: the seam a case uses
// to change the process tree at a chosen read
function fakeAddon(): PeerAddon & {
  peerPid: number;
  table: Map<number, { ppid: number; start: number }>;
  fds: Map<number, { pid: number; uid: number } | 'closed'>;
  onPeer: (() => void) | null;
} {
  const table = new Map([
    [ENGINE, { ppid: 1, start: 10 }],
    [CHILD, { ppid: ENGINE, start: 20 }],
    [STRANGER, { ppid: 1, start: 30 }],
    [DAEMON, { ppid: 1, start: 5 }],
    [ENGINE_HOST, { ppid: DAEMON, start: 6 }],
    [NEXT_DAEMON, { ppid: 1, start: 8 }],
    [NEXT_ENGINE, { ppid: 1, start: 50 }],
  ]);
  const addon = {
    table,
    fds: new Map<number, { pid: number; uid: number } | 'closed'>(), // a descriptor's own peer; any other's is `peerPid`
    peerPid: CHILD,
    onPeer: null as (() => void) | null,
    version: PEER_AUTH_VERSION,
    peer: (fd: number) => {
      const own = addon.fds.get(fd);
      if (own === 'closed') throw new Error('EBADF');
      if (!own) addon.onPeer?.();
      return own ?? { pid: addon.peerPid, uid };
    },
    process: (pid: number) => table.get(pid) ?? null,
  };
  return addon;
}

type RelayLink = { fd: number; confirm(): Promise<boolean> } | null;
type Relaying = { relay(link: RelayLink): void };
const settled = () => new Promise((resolve) => setImmediate(resolve));

// The app's machine link ready, connected to `pid`: the backend reads the connected daemon from it, and holds no pass
// until a request on the same link is answered after that read (`confirm`)
async function attach(backend: Relaying, addon: ReturnType<typeof fakeAddon>, pid: number, peerUid = uid, confirm: () => Promise<boolean> = async () => true) {
  addon.fds.set(MACHINE_FD, { pid, uid: peerUid });
  backend.relay({ fd: MACHINE_FD, confirm });
  await settled();
}

// A raw client that writes a request at once and keeps what it hears, and whether the server closed it.
function rawClient(path: string) {
  const socket: Socket = connect(path);
  const heard: Buffer[] = [];
  let closed = false;
  socket.on('data', (chunk) => void heard.push(chunk));
  const frames = () => {
    const all = Buffer.concat(heard);
    let count = 0;
    for (let at = 0; at + 4 <= all.length; at += 4 + all.readUInt32LE(at)) if (at + 4 + all.readUInt32LE(at) <= all.length) count += 1;
    return count;
  };
  socket.on('error', () => {});
  socket.on('close', () => void (closed = true));
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tabs.query', params: {} }));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  socket.write(Buffer.concat([header, body]));
  return { socket, heard: () => Buffer.concat(heard).length, frames, closed: () => closed };
}

const until = async (done: () => boolean, ms = 2000) => {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

describe('a peer judged at accept, before anything is read', () => {
  it('a peer outside the engine\'s tree is destroyed at once, unread, with one log line and the count', async () => {
    const addon = fakeAddon();
    const h = harness({ peer: { addon } });
    h.backend.engineProcess(A, ENGINE);
    addon.peerPid = STRANGER;
    const client = rawClient(h.backend.socketPathFor(A)!);
    await until(client.closed);
    expect(client.heard()).toBe(0); // no hello
    expect(accepted).toHaveLength(1);
    expect(accepted[0]!.bytesRead).toBe(0);
    expect(h.logs).toEqual([`cua socket of A: refused peer pid ${STRANGER} (not_descendant)`]);
    expect(h.backend.inspect()).toMatchObject({ peerModule: 'loaded', sessions: { A: { connections: 0, refused: 1 } } });
  });

  it('a peer under the engine is accepted and hears the hello; its early request is answered once it is let in', async () => {
    const addon = fakeAddon();
    const h = harness({ peer: { addon } });
    h.backend.engineProcess(A, ENGINE);
    const host = await connectFakeHost(h.backend.socketPathFor(A)!);
    tracked.hosts.push(host);
    expect(host.hello).toMatchObject({ extensionInstanceId: 'maws:A' });
    const early = rawClient(h.backend.socketPathFor(A)!);
    await until(() => early.frames() === 2); // the hello, then the answer to what it wrote before it was let in
    await until(() => h.backend.inspect().sessions.A!.connections === 2);
    expect(h.backend.inspect().sessions.A).toMatchObject({ connections: 2, refused: 0 });
    early.socket.destroy();
  });
});

describe('the wait for the session\'s engine', () => {
  it('a root arriving within the wait accepts, and the hello follows', async () => {
    const addon = fakeAddon();
    const h = harness({ peer: { addon } });
    const path = h.backend.socketPathFor(A)!;
    const hosting = connectFakeHost(path);
    await until(() => accepted.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(accepted[0]!.bytesRead).toBe(0); // held unread while it waits
    h.backend.engineProcess(A, ENGINE);
    const host = await hosting;
    tracked.hosts.push(host);
    expect(host.hello).toMatchObject({ extensionInstanceId: 'maws:A' });
    expect(h.backend.inspect().sessions.A).toMatchObject({ connections: 1, refused: 0 });
  });

  it('a peer whose engine never becomes known is refused no_root once the wait is out, its bytes unread; a root set later changes nothing', async () => {
    const addon = fakeAddon();
    const h = harness({ peer: { addon } });
    const client = rawClient(h.backend.socketPathFor(A)!);
    const started = Date.now();
    await until(client.closed, PEER_ROOT_WAIT_MS + 1000);
    expect(Date.now() - started).toBeGreaterThanOrEqual(PEER_ROOT_WAIT_MS - 50);
    expect(client.heard()).toBe(0);
    expect(accepted[0]!.bytesRead).toBe(0);
    expect(h.logs).toEqual([`cua socket of A: refused peer pid ${CHILD} (no_root)`]);
    h.backend.engineProcess(A, ENGINE);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.backend.inspect().sessions.A).toMatchObject({ connections: 0, refused: 1 });
  }, 10_000);
});

// P5 O5 M5 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, Interfaces §H): on the daemon shape the engine's peer is
// checked by `mawsd`, which relays the connection from its own process; the app admits it by the daemon's exact instance
// (the peer of the app's live machine.sock connection, its start read then), at once, without waiting for the session's
// engine; a change of that identity ends what the old one relayed.
// What was admitted as a descendant of the session's engine is that engine's (the embedded shape's direct path): it ends
// when the root changes or goes, its leases with it; the same engine's next status keeps it, and what the daemon relayed
// follows the relay's own rules
describe('a change of the session\'s engine', () => {
  it.each([
    ['replaced by another', NEXT_ENGINE],
    ['gone', null],
  ])('ends the connections admitted under the old engine once it is %s, releasing their leases; the relay\'s stay', async (_, next) => {
    const addon = fakeAddon();
    const h = harness({ peer: { addon } });
    h.backend.engineProcess(A, ENGINE);
    const tab = h.personTab();
    const own = await connectFakeHost(h.backend.socketPathFor(A)!); // CHILD, under ENGINE
    tracked.hosts.push(own);
    await own.request('debugger.attach', { tabId: await h.idOf(own, tab) });
    await attach(h.backend, addon, DAEMON);
    addon.peerPid = DAEMON;
    const relayed = await connectFakeHost(h.backend.socketPathFor(A)!);
    tracked.hosts.push(relayed);
    expect(h.backend.inspect().sessions.A).toMatchObject({ connections: 2, leased: [tab.tab.tabId] });
    h.backend.engineProcess(A, ENGINE); // the same engine's next status
    expect(await own.request('tabs.query', {})).toHaveLength(1);
    h.backend.engineProcess(A, next);
    await until(() => !own.socketState().open);
    expect(own.socketState()).toMatchObject({ open: false, endedByMaws: true });
    expect(h.backend.inspect().sessions.A).toMatchObject({ connections: 1, leased: [] });
    expect(await relayed.request('tabs.query', {})).toHaveLength(1);
  });

  // the root that let the peer in is the check's own: an engine that exits as the check ends leaves its child under
  // launchd, and a second walk would find no engine to tie the connection to
  it('ties the connection to the engine that admitted it even when that engine exits as the check ends', async () => {
    const addon = fakeAddon();
    const h = harness({ peer: { addon } });
    h.backend.engineProcess(A, ENGINE);
    const tab = h.personTab();
    let reads = 0;
    addon.onPeer = () => {
      if (++reads !== 2) return; // the check's last read: the walk has found ENGINE
      addon.table.delete(ENGINE);
      addon.table.set(CHILD, { ppid: 1, start: 20 }); // reparented to launchd
    };
    const own = await connectFakeHost(h.backend.socketPathFor(A)!);
    tracked.hosts.push(own);
    addon.onPeer = null;
    await own.request('debugger.attach', { tabId: await h.idOf(own, tab) });
    expect(h.backend.inspect().sessions.A).toMatchObject({ connections: 1, leased: [tab.tab.tabId] });
    h.backend.engineProcess(A, NEXT_ENGINE);
    await until(() => !own.socketState().open);
    expect(own.socketState()).toMatchObject({ open: false, endedByMaws: true });
    expect(h.backend.inspect().sessions.A).toMatchObject({ connections: 0, leased: [] });
  });
});

describe('the daemon\'s relay', () => {
  it('is admitted by its exact instance at once, with no engine known for the session', async () => {
    const addon = fakeAddon();
    const h = harness({ peer: { addon } });
    await attach(h.backend, addon, DAEMON);
    addon.peerPid = DAEMON;
    const started = Date.now();
    const host = await connectFakeHost(h.backend.socketPathFor(A)!);
    tracked.hosts.push(host);
    expect(host.hello).toMatchObject({ extensionInstanceId: 'maws:A' });
    expect(Date.now() - started).toBeLessThan(PEER_ROOT_WAIT_MS);
    expect(h.backend.inspect().sessions.A).toMatchObject({ connections: 1, refused: 0 });
  });

  it('refuses the daemon\'s pid once another process holds it, a descendant of the daemon that is not the daemon, and the daemon after it detached', async () => {
    const addon = fakeAddon();
    const h = harness({ peer: { addon } });
    h.backend.engineProcess(A, ENGINE);
    await attach(h.backend, addon, DAEMON);
    addon.table.set(DAEMON, { ppid: 1, start: 99 }); // the daemon exited and its pid was taken
    addon.peerPid = DAEMON;
    const reused = rawClient(h.backend.socketPathFor(A)!);
    await until(reused.closed);
    addon.table.set(DAEMON, { ppid: 1, start: 5 });
    addon.peerPid = ENGINE_HOST;
    const hostOfEngines = rawClient(h.backend.socketPathFor(A)!);
    await until(hostOfEngines.closed);
    h.backend.relay(null);
    addon.peerPid = DAEMON;
    const detached = rawClient(h.backend.socketPathFor(A)!);
    await until(detached.closed);
    expect([reused.heard(), hostOfEngines.heard(), detached.heard()]).toEqual([0, 0, 0]);
    expect(h.logs).toEqual([
      `cua socket of A: refused peer pid ${DAEMON} (not_descendant)`,
      `cua socket of A: refused peer pid ${ENGINE_HOST} (not_descendant)`,
      `cua socket of A: refused peer pid ${DAEMON} (not_descendant)`,
    ]);
  });

  it('trusts no machine link peer of another user, nor one whose descriptor cannot be read', async () => {
    const addon = fakeAddon();
    const h = harness({ peer: { addon } });
    h.backend.engineProcess(A, ENGINE);
    await attach(h.backend, addon, DAEMON, uid + 1);
    addon.peerPid = DAEMON;
    const other = rawClient(h.backend.socketPathFor(A)!);
    await until(other.closed);
    addon.fds.set(MACHINE_FD, 'closed'); // the connection ended before its peer was read
    h.backend.relay({ fd: MACHINE_FD, confirm: async () => true });
    await settled();
    const unread = rawClient(h.backend.socketPathFor(A)!);
    await until(unread.closed);
    expect([other.heard(), unread.heard()]).toEqual([0, 0]);
  });

  // what a daemon relayed it relayed as that daemon: when the app's machine link loses it or reaches another, its
  // connections end (their leases with them); a connection from the session's own engine stays
  it.each([
    ['the machine link down', async (backend: Relaying) => backend.relay(null)],
    ['another daemon attached', (backend: Relaying, addon: ReturnType<typeof fakeAddon>) => attach(backend, addon, NEXT_DAEMON)],
  ])('ends the connections the daemon relayed at %s, and keeps the engine\'s own', async (_, change) => {
    const addon = fakeAddon();
    const h = harness({ peer: { addon } });
    h.backend.engineProcess(A, ENGINE);
    await attach(h.backend, addon, DAEMON);
    addon.peerPid = DAEMON;
    const relayed = await connectFakeHost(h.backend.socketPathFor(A)!);
    tracked.hosts.push(relayed);
    expect(await relayed.request('tabs.query', {})).toEqual([]);
    addon.peerPid = CHILD;
    const own = await connectFakeHost(h.backend.socketPathFor(A)!);
    tracked.hosts.push(own);
    expect(h.backend.inspect().sessions.A).toMatchObject({ connections: 2 });
    await change(h.backend, addon);
    await relayed.closed;
    expect(relayed.socketState()).toMatchObject({ open: false, endedByMaws: true });
    expect(await own.request('tabs.query', {})).toEqual([]);
    expect(h.backend.inspect().sessions.A).toMatchObject({ connections: 1 });
  });

  // `peer(fd)` keeps the pid of a peer that died until the link's close is handled; the pid may be reused meanwhile,
  // so the start read for it may be the replacement's. A request on the same link answered after the read proves the
  // daemon lived past it, and the start read again must be the same.
  describe('binds the pass to the connected instance', () => {
    it('sets no pass when the start read again after the answer is another', async () => {
      const addon = fakeAddon();
      const h = harness({ peer: { addon } });
      h.backend.engineProcess(A, ENGINE);
      await attach(h.backend, addon, DAEMON, uid, async () => {
        addon.table.set(DAEMON, { ppid: 1, start: 99 }); // replaced by the time the answer came
        return true;
      });
      addon.peerPid = DAEMON;
      const client = rawClient(h.backend.socketPathFor(A)!);
      await until(client.closed);
      expect(client.heard()).toBe(0);
    });

    // the engine's status arriving meanwhile judges the sockets waiting for the engine, not the daemon's
    it('a relayed socket waiting for the confirmation keeps waiting through the session\'s engine status', async () => {
      const addon = fakeAddon();
      const h = harness({ peer: { addon } });
      let answer!: (ok: boolean) => void;
      await attach(h.backend, addon, DAEMON, uid, () => new Promise((resolve) => (answer = resolve)));
      addon.peerPid = DAEMON;
      const hosting = connectFakeHost(h.backend.socketPathFor(A)!);
      await settled();
      h.backend.engineProcess(A, ENGINE);
      await settled();
      answer(true);
      const host = await hosting;
      tracked.hosts.push(host);
      expect(host.hello).toMatchObject({ extensionInstanceId: 'maws:A' });
      expect(h.backend.inspect().sessions.A).toMatchObject({ connections: 1, refused: 0 });
    });

    // nothing queued under one link is served under the next, even when the next reaches the same daemon (panel
    // scalpel-1#2): its old confirmation's waiting sockets go with the link
    it('a relayed socket waiting for a confirmation is destroyed unread when the link goes, and the next link\'s confirmation never serves it', async () => {
      const addon = fakeAddon();
      const h = harness({ peer: { addon } });
      await attach(h.backend, addon, DAEMON, uid, () => new Promise(() => {}));
      addon.peerPid = DAEMON;
      const client = rawClient(h.backend.socketPathFor(A)!); // its tabs.query sits unread while the confirmation is under way
      await until(() => accepted.length === 1);
      await settled();
      h.backend.relay(null); // the link went down
      await attach(h.backend, addon, DAEMON); // and came back to the same daemon, confirmed at once
      await until(() => client.closed() || client.heard() > 0);
      expect(client.heard()).toBe(0);
      expect(client.closed()).toBe(true);
      expect(accepted[0]!.bytesRead).toBe(0);
      expect(h.backend.inspect().sessions.A).toMatchObject({ connections: 0 });
    });

    it('a socket from the daemon\'s pid accepted while no link was up is not admitted as the relay of a later link', async () => {
      const addon = fakeAddon();
      const h = harness({ peer: { addon } });
      addon.peerPid = DAEMON;
      const client = rawClient(h.backend.socketPathFor(A)!); // no link: it waits for the session's engine
      await until(() => accepted.length === 1);
      await settled();
      await attach(h.backend, addon, DAEMON); // a link comes up, confirmed at once
      await settled();
      expect([client.heard(), client.closed()]).toEqual([0, false]); // not let in by the confirmation
      h.backend.engineProcess(A, ENGINE); // judged now, with no relay of its own link's to pass as
      await until(client.closed);
      expect(client.heard()).toBe(0);
      expect(h.logs).toEqual([`cua socket of A: refused peer pid ${DAEMON} (not_descendant)`]);
    });
  });

  it('keeps what the daemon relayed when the same daemon is read again', async () => {
    const addon = fakeAddon();
    const h = harness({ peer: { addon } });
    await attach(h.backend, addon, DAEMON);
    addon.peerPid = DAEMON;
    const relayed = await connectFakeHost(h.backend.socketPathFor(A)!);
    tracked.hosts.push(relayed);
    await attach(h.backend, addon, DAEMON); // a machine state change that reached the same daemon
    expect(await relayed.request('tabs.query', {})).toEqual([]);
  });
});

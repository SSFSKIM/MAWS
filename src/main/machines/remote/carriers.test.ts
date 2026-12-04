// The link's carriers (P5 O7 M1, "Carriers"): which addresses are dialled, the direct race, and the relay socket's
// multiplex against a stand-in hub on loopback.
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { decodeChannelFrame, encodeChannelFrame, tagBytes, CHANNEL_CLOSE, type ByteDuplex } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket as ServerSocket } from 'ws';
import { CARRIER_CLOSED, dialDirect, isTailnetAddress, openRelaySocket, raceDirect, RelayUpgradeError } from './carriers';

const servers: WebSocketServer[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    for (const client of server.clients) client.terminate();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function serve(options: { verify?: (headers: Record<string, unknown>) => number | null } = {}): Promise<{ url: string; sockets: ServerSocket[] }> {
  const sockets: ServerSocket[] = [];
  const server = new WebSocketServer({
    host: '127.0.0.1',
    port: 0,
    verifyClient: options.verify === undefined ? undefined : (info, done) => {
      const status = options.verify!(info.req.headers);
      done(status === null, status ?? undefined);
    },
  });
  servers.push(server);
  server.on('connection', (socket) => void sockets.push(socket));
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  return { url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`, sockets };
}

const until = async <T>(check: () => T | undefined | null | false, ms = 2000): Promise<T> => {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe('tailnet addresses', () => {
  it('dials only ws:// addresses on the tailnet’s ranges', () => {
    expect(isTailnetAddress('ws://100.64.0.1:47830')).toBe(true);
    expect(isTailnetAddress('ws://100.127.255.254:47830')).toBe(true);
    expect(isTailnetAddress('ws://[fd7a:115c:a1e0::1]:47830')).toBe(true);
    for (const address of ['ws://100.128.0.1:47830', 'ws://100.63.255.255:47830', 'ws://127.0.0.1:47830', 'ws://192.168.1.2:47830', 'wss://100.64.0.1:47830', 'http://100.64.0.1:47830', 'ws://[fd7a:115c:a1e1::1]:47830', 'ws://mini.tailnet.ts.net:47830', 'ws://u:p@100.64.0.1:47830', 'not a url']) {
      expect(isTailnetAddress(address), address).toBe(false);
    }
  });
});

describe('the direct race', () => {
  it('takes the first address to open and closes the rest', async () => {
    const closed: string[] = [];
    const carrier = (url: string): ByteDuplex => ({ send: () => {}, onBytes: () => {}, close: () => void closed.push(url) });
    const won = await raceDirect(['ws://a', 'ws://b', 'ws://c'], 1000, (url) =>
      url === 'ws://c' ? Promise.reject(new Error('refused')) : new Promise((resolve) => setTimeout(() => resolve(carrier(url)), url === 'ws://a' ? 30 : 5)),
    );
    expect(won.url).toBe('ws://b');
    await until(() => closed.length === 1);
    expect(closed).toEqual(['ws://a']);
  });

  it('rejects when none opens within the timeout', async () => {
    await expect(raceDirect(['ws://a'], 20, () => new Promise(() => {}))).rejects.toThrow(/within 20 ms/);
  });

  // The 12-03 mini swap: every dial failed, and the log said nothing of why. The words name no address: lines are shared.
  it('says how many addresses it dialled and how each failed, naming none of them', async () => {
    const answering = await serve({ verify: () => 503 });
    const gone = createServer();
    await new Promise<void>((resolve) => gone.listen(0, '127.0.0.1', resolve));
    const closed = `ws://127.0.0.1:${(gone.address() as AddressInfo).port}`;
    await new Promise<void>((resolve) => gone.close(() => resolve()));
    const failed = await raceDirect([answering.url, closed], 2000, dialDirect).catch((error: Error) => error.message);
    expect(failed).toBe('no direct address opened (2 dialled: answered 503, ECONNREFUSED)');

    const refused = Object.assign(new Error('connect ECONNREFUSED 100.64.1.2:47830'), { code: 'ECONNREFUSED' });
    const late = await raceDirect(['ws://100.64.1.1:47830', 'ws://100.64.1.2:47830'], 20, (url) => (url.includes('1.2:') ? Promise.reject(refused) : new Promise(() => {}))).catch((error: Error) => error.message);
    expect(late).toBe('no direct address opened within 20 ms (2 dialled: timed out, ECONNREFUSED)');

    // only known words pass: an uncoded error, or an odd code, may hold a URL, and is `failed`
    const invalid = new SyntaxError('Invalid URL: ws://100.64.1.2:99999');
    const odd = Object.assign(new Error('x'), { code: 'at ws://100.64.1.2:47830' });
    const unknown = await raceDirect(['ws://100.64.1.1:47830', 'ws://100.64.1.2:47830'], 2000, (url) => Promise.reject(url.includes('1.1:') ? invalid : odd)).catch((error: Error) => error.message);
    expect(unknown).toBe('no direct address opened (2 dialled: failed, failed)');
    for (const words of [failed, late, unknown]) expect(words).not.toMatch(/127\.0\.0\.1|100\.64|ws:|47830/);
  });

  it('carries binary messages both ways over a real socket, and reports its end as `carrier`', async () => {
    const hub = await serve();
    const carrier = await dialDirect(hub.url, 1000);
    const got: Uint8Array[] = [];
    const ends: string[] = [];
    carrier.onBytes((bytes) => void got.push(bytes));
    carrier.onClose?.((reason) => void ends.push(reason));
    const [socket] = await until(() => (hub.sockets.length === 1 ? hub.sockets : null));
    const echoed = new Promise<Buffer>((resolve) => socket.once('message', (data) => resolve(data as Buffer)));
    carrier.send(new Uint8Array([1, 2, 3]));
    expect([...(await echoed)]).toEqual([1, 2, 3]);
    socket.send(new Uint8Array([9]), { binary: true });
    await until(() => got.length === 1);
    expect([...got[0]]).toEqual([9]);
    socket.close(4000, 'removed');
    await until(() => ends.length === 1);
    expect(ends).toEqual([CARRIER_CLOSED]);
  });
});

// P5 O15 M2b §F: both opens take an abort signal; aborted, the socket is terminated and the open rejects.
describe('an aborted open', () => {
  /** A listener that accepts TCP and never answers the upgrade: an open that hangs above TCP. */
  async function silent(): Promise<{ url: string; sockets: Socket[]; ended: Set<Socket>; close(): Promise<void> }> {
    const sockets: Socket[] = [];
    const ended = new Set<Socket>();
    const server = createServer((socket) => {
      sockets.push(socket);
      socket.on('close', () => void ended.add(socket));
      socket.resume(); // the upgrade request read and never answered
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    return {
      url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
      sockets,
      ended,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  it('rejects a direct dial at its abort and terminates the socket', async () => {
    const hub = await silent();
    try {
      const controller = new AbortController();
      const dial = dialDirect(hub.url, 5_000, controller.signal);
      const [socket] = await until(() => (hub.sockets.length === 1 ? hub.sockets : null));
      controller.abort(new Error('the window opened'));
      await expect(dial).rejects.toThrow('the window opened');
      await until(() => hub.ended.has(socket));
      await expect(dialDirect(hub.url, 5_000, controller.signal), 'aborted before it begins').rejects.toThrow('the window opened');
    } finally {
      for (const socket of hub.sockets) socket.destroy();
      await hub.close();
    }
  });

  it('rejects a relay socket’s open at its abort and terminates the socket', async () => {
    const hub = await silent();
    try {
      const controller = new AbortController();
      const open = openRelaySocket(hub.url, {}, 10_000, controller.signal);
      const [socket] = await until(() => (hub.sockets.length === 1 ? hub.sockets : null));
      controller.abort();
      await expect(open).rejects.toThrow(/aborted/);
      await until(() => hub.ended.has(socket));
    } finally {
      for (const socket of hub.sockets) socket.destroy();
      await hub.close();
    }
  });
});

describe('the relay socket', () => {
  it('opens a channel by tag, maps the hub’s channel id, and ends every channel when its socket closes', async () => {
    const hub = await serve({ verify: (headers) => (headers['x-test-member'] === 'a' ? null : 401) });
    await expect(openRelaySocket(hub.url, {})).rejects.toBeInstanceOf(RelayUpgradeError);
    const relay = await openRelaySocket(hub.url, { 'x-test-member': 'a' });
    const [socket] = await until(() => (hub.sockets.length === 1 ? hub.sockets : null));
    const frames: ReturnType<typeof decodeChannelFrame>[] = [];
    socket.on('message', (data, isBinary) => {
      if (isBinary) frames.push(decodeChannelFrame(new Uint8Array(data as Buffer)));
    });
    const one = await relay.dial();
    const two = await relay.dial();
    const heard: Record<string, number[][]> = { one: [], two: [] };
    const ends: string[] = [];
    one.onBytes((b) => void heard.one.push([...b]));
    two.onBytes((b) => void heard.two.push([...b]));
    one.onClose?.((r) => void ends.push(`one ${r}`));
    two.onClose?.((r) => void ends.push(`two ${r}`));
    one.send(new Uint8Array([10]));
    two.send(new Uint8Array([20]));
    one.send(new Uint8Array([11])); // queued until the hub answers the open
    await until(() => frames.length === 2);
    expect(frames.map((f) => [f!.type, [...f!.payload]])).toEqual([
      ['open', [10]],
      ['open', [20]],
    ]);
    const [tagOne, tagTwo] = frames.map((f) => f!.channel);
    socket.send(encodeChannelFrame('open', 700, tagBytes(tagOne)), { binary: true });
    socket.send(encodeChannelFrame('open', 701, tagBytes(tagTwo)), { binary: true });
    await until(() => frames.length === 3);
    expect([frames[2]!.type, frames[2]!.channel, [...frames[2]!.payload]]).toEqual(['data', 700, [11]]);
    socket.send(encodeChannelFrame('data', 701, new Uint8Array([21])), { binary: true });
    socket.send('{"t":"presence","online":true,"pending":{}}');
    await until(() => heard.two.length === 1);
    expect(heard).toEqual({ one: [], two: [[21]] });
    socket.send(encodeChannelFrame('close', 700, CHANNEL_CLOSE['endpoint-gone']), { binary: true });
    await until(() => ends.length === 1);
    expect(ends).toEqual(['one carrier']);
    const closed: string[] = [];
    relay.onClose((r) => void closed.push(r));
    socket.terminate();
    await until(() => ends.length === 2 && closed.length === 1);
    expect(ends).toEqual(['one carrier', 'two carrier']);
    await expect(relay.dial()).rejects.toThrow(/closed/);
  });
});

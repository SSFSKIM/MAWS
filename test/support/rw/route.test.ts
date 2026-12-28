import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { expect, test } from 'vitest';
import { NativeRoute, WireClock } from './route';

test('propagation overlaps serialization but sockets sharing a direction cannot multiply bandwidth', () => {
  const wire = new WireClock('quick');
  expect(wire.due(0, 125_000)).toBe(30);
  expect(wire.due(1, 125_000)).toBe(40);
  expect(wire.due(90, 125_000)).toBe(120);
  const slow = new WireClock('impaired');
  expect(slow.due(0, 125_000)).toBe(200);
  expect(slow.due(20, 125_000)).toBe(300);
});

test('slow replies arrive later, and a cut takes them back to their time', () => {
  const route = new NativeRoute('macos/direct/quick');
  const { up, down } = route as unknown as { up: WireClock; down: WireClock };
  route.slowReplies(400);
  expect([up.due(0, 0), down.due(0, 0)]).toEqual([20, 420]);
  route.cut();
  expect(down.due(0, 0)).toBe(20);
});

const barrier = '11111111111111111111111111111111:A/send:macos/direct/quick#0';
const request = 'GET /api/machines/test/socket HTTP/1.1\r\n\r\n';

// Real loopback connections, no elapsed-time assertions. Each write waits for the previous echo.
const echoed = async (client: Socket, msg: string) => {
  client.write(msg);
  expect((await once(client, 'data'))[0].toString()).toBe(msg);
};
async function rig() {
  let now = 100;
  const route = new NativeRoute('macos/direct/quick', () => now);
  route.bindTarget('test');
  const server = createServer(socket => {
    socket.on('error', () => socket.destroy());
    socket.pipe(socket);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const pipe = await route.pipe('direct', 'http://127.0.0.1:' + (server.address() as AddressInfo).port);
  const client = connect(Number(new URL(pipe.url).port), '127.0.0.1');
  const echo = (msg: string) => echoed(client, msg);
  return {
    route, echo, server, dial: () => connect(Number(new URL(pipe.url).port), '127.0.0.1'), advance: (ms: number) => { now += ms; },
    async close() {
      client.destroy();
      await pipe.close();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}

test('five fresh echoes must use the shaped carrier; count both directions once and expire at the barrier', async () => {
  const r = await rig();
  try {
    await r.echo(request);
    let n = 0;
    const ping = async () => {
      await r.echo('p');
      r.advance(41);
      return { carrier: 'direct', rtt: 40.1 + n++ };
    };
    const sample = await r.route.calibrate(barrier, ping);
    expect(sample()).toEqual({ barrier, path: r.route.path, rtt: [41,42,43,44,45], ageMs: 205 });
    expect(r.route.wireBytes).toBe(2 * (request.length + 5));
    expect(r.route.carrierBytes).toBe(2 * (request.length + 5));
    await expect(r.route.calibrate(barrier, async () => ({ carrier: 'direct', rtt: 60 }))).rejects.toThrow();
    await expect(r.route.calibrate(barrier, async () => ({ ...await ping(), carrier: 'relay' }))).rejects.toThrow();
    await expect(r.route.calibrate(barrier, async () => ({ ...await ping(), rtt: 4 }))).rejects.toThrow();
    r.advance(60_000);
    expect(() => sample()).toThrow();
    const fresh = await r.route.calibrate(barrier, ping);
    r.route.cut();
    r.route.restore();
    expect(() => fresh()).toThrow();
  } finally { await r.close(); }
});

test('a restore is the channel the link took: the other route’s losing dial is no switch, a channel over it is', async () => {
  const r = await rig();
  const hub = await r.route.pipe('relay', 'http://127.0.0.1:' + (r.server.address() as AddressInfo).port);
  try {
    await r.echo(request);
    r.route.cut();
    const confirm = r.route.afterCut();
    r.route.restore();
    const lost = connect(Number(new URL(hub.url).port), '127.0.0.1');
    await echoed(lost, request);
    const won = r.dial();
    await echoed(won, request);
    lost.destroy();
    expect(() => confirm({ carrier: 'direct', switched: false })).not.toThrow();
    expect(() => confirm({ carrier: 'direct', switched: true })).toThrow('switched');
    expect(() => confirm({ carrier: 'relay', switched: false })).toThrow('unverified');
    expect(() => confirm(null)).toThrow('unverified');
    won.destroy();
  } finally {
    await hub.close();
    await r.close();
  }
});

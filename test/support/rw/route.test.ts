import { once } from 'node:events';
import { connect, createServer, type AddressInfo } from 'node:net';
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

const barrier = '11111111111111111111111111111111:A/send:macos/direct/quick#0';
const request = 'GET /api/machines/test/socket HTTP/1.1\r\n\r\n';

// Real loopback connections, no elapsed-time assertions. Each write waits for the previous echo.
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
  const echo = async (msg: string) => {
    client.write(msg);
    expect((await once(client, 'data'))[0].toString()).toBe(msg);
  };
  return {
    route, echo, advance: (ms: number) => { now += ms; },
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

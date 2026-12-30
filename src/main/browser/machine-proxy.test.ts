// The browser's proxy to a machine (machine-proxy.ts) over real sockets: who it answers, which ports it reaches, and what
// arrives at the server and comes back.
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { NearEnd } from '../lane-b/remote-forward';
import { joinedEnds, startMachineProxy, type MachineProxy } from './machine-proxy';

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

const listen = (server: Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => (stops.push(() => (server.close(), server.closeAllConnections())), resolve((server.address() as AddressInfo).port))));

/** A machine whose port 5173 is `server`'s: a byte carrier in place of the link. */
async function machine(serve: (req: IncomingMessage, body: string, res: import('node:http').ServerResponse) => void, refuse: (near: NearEnd) => void = (near) => void near.resetAndDestroy()) {
  const asked: { method: string; url: string; headers: IncomingMessage['headers']; raw: string[]; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      asked.push({ method: req.method!, url: req.url!, headers: req.headers, raw: req.rawHeaders, body });
      serve(req, body, res);
    });
  });
  const port = await listen(server);
  const reached: number[] = [];
  let open = 0;
  const proxy = await startMachineProxy({
    allowed: (asked) => asked === 5173 || asked === 6000,
    connect: (to, near: NearEnd, opened) => {
      reached.push(to);
      if (to === 6000) return refuse(near); // nothing listens there
      const far = connect(port, '127.0.0.1', () => {
        opened?.();
        near.on('data', (chunk: Buffer) => far.write(chunk));
        near.resume();
      });
      open += 1;
      far.on('data', (chunk) => near.write(chunk));
      far.on('end', () => near.end(() => near.destroy()));
      far.on('error', () => {});
      near.once('close', () => ((open -= 1), far.destroy()));
    },
  });
  stops.push(() => proxy.close());
  return { asked, server, proxy, reached, open: () => open };
}
const auth = ({ credentials }: MachineProxy) => ({ 'proxy-authorization': `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')}` });

function through(proxy: MachineProxy, url: string, { method = 'GET', headers = auth(proxy) as Record<string, string>, body }: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  return new Promise<{ status: number; headers: IncomingMessage['headers']; body: string }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: proxy.port, path: url, method, headers: { host: new URL(url).host, ...headers } }, (res) => {
      let text = '';
      res.on('data', (chunk: Buffer) => (text += chunk.toString()));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: text }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}

/** A CONNECT, and what comes back on it. */
async function tunnel(proxy: MachineProxy, to: string, headers: Record<string, string> = auth(proxy)) {
  const socket: Socket = connect(proxy.port, '127.0.0.1');
  stops.push(() => socket.destroy());
  const seen = { text: '', closed: false };
  socket.on('data', (chunk) => (seen.text += chunk.toString())).on('error', () => {}).on('close', () => (seen.closed = true));
  socket.write(`CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
  return { socket, seen };
}
async function until(check: () => boolean): Promise<void> {
  for (const deadline = Date.now() + 5000; !check(); await new Promise((resolve) => setTimeout(resolve, 5))) if (Date.now() > deadline) throw new Error('timed out waiting');
}

describe('the browser’s proxy to a machine', () => {
  it('answers nobody without this start’s secret, and reaches nothing for them', async () => {
    const m = await machine((_req, _body, res) => res.end('page'));
    for (const headers of [{}, { 'proxy-authorization': `Basic ${Buffer.from('maws:guess').toString('base64')}` }] as Record<string, string>[]) {
      expect((await through(m.proxy, 'http://localhost:5173/', { headers })).status).toBe(407);
      const { seen } = await tunnel(m.proxy, 'localhost:5173', headers);
      await until(() => seen.closed);
      expect(seen.text).toContain('407');
    }
    expect([m.reached, m.asked]).toEqual([[], []]);
  });

  it('gives the server the request as the page sent it, and the page the server’s answer', async () => {
    const m = await machine((_req, _body, res) => {
      res.writeHead(201, 'Made', [['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2'], ['X-Own', 'yes']] as never);
      res.end('made');
    });
    const answer = await through(m.proxy, 'http://localhost:5173/form?x=1', { method: 'POST', body: 'a=b', headers: { ...auth(m.proxy), origin: 'http://localhost:5173', cookie: 's=1', connection: 'x-hop', 'x-hop': '1', 'content-type': 'text/plain', 'content-length': '3' } });
    expect(answer).toMatchObject({ status: 201, body: 'made', headers: { 'set-cookie': ['a=1', 'b=2'], 'x-own': 'yes' } });
    expect(m.asked).toMatchObject([{ method: 'POST', url: '/form?x=1', body: 'a=b', headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: 's=1', 'content-type': 'text/plain' } }]);
    expect(Object.keys(m.asked[0]!.headers).filter((name) => name.startsWith('proxy') || name === 'x-hop')).toEqual([]);
  });

  it('reaches only the ports that are open, on a loopback host', async () => {
    const m = await machine((_req, _body, res) => res.end('page'));
    for (const url of ['http://localhost:9999/', 'http://example.com:5173/', 'http://127.0.0.2:5173/']) await expect(through(m.proxy, url)).rejects.toThrow();
    for (const to of ['localhost:9999', 'example.com:5173']) {
      const { seen } = await tunnel(m.proxy, to);
      await until(() => seen.closed);
      expect(seen.text).toBe('');
    }
    expect(m.reached).toEqual([]);
    await expect(through(m.proxy, 'http://localhost:6000/'), 'one nothing listens on').rejects.toThrow();
  });

  it.each<[string, (near: NearEnd) => void]>([
    ['at once', (near) => near.resetAndDestroy()],
    ['at once, with no error', (near) => near.destroy()], // no Node version tells http of this one
    ['a microtask later', (near) => queueMicrotask(() => near.resetAndDestroy())],
    ['a tick later', (near) => process.nextTick(() => near.resetAndDestroy())],
    ['a turn later', (near) => setImmediate(() => near.resetAndDestroy())],
    ['once the request is on its way', (near) => setTimeout(() => near.resetAndDestroy(), 20)],
  ])('resets the page’s request and its tunnel when the machine refuses %s', async (_when, refuse) => {
    const m = await machine((_req, _body, res) => res.end('page'), refuse);
    for (let i = 0; i < 20; i += 1) {
      let over = false;
      void through(m.proxy, 'http://localhost:6000/', i % 2 === 0 ? {} : { method: 'POST', body: 'a=b' }).catch(() => (over = true));
      const { seen } = await tunnel(m.proxy, 'localhost:6000');
      await until(() => over && seen.closed);
      expect(seen.text).toBe('');
    }
  });

  it('hands an event stream on as it comes, and lets go of it with the page', async () => {
    let push: (text: string) => void = () => {};
    const m = await machine((_req, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.flushHeaders();
      push = (text) => void res.write(text);
    });
    const seen: string[] = [];
    const req = request({ host: '127.0.0.1', port: m.proxy.port, path: 'http://localhost:5173/events', headers: { host: 'localhost:5173', ...auth(m.proxy) } });
    req.on('error', () => {});
    const opened = new Promise<void>((resolve) => req.on('response', (res) => (res.on('data', (chunk: Buffer) => seen.push(chunk.toString())), res.on('error', () => {}), resolve())));
    req.end();
    await opened;
    push('one');
    await until(() => seen.join('') === 'one');
    push('two');
    await until(() => seen.join('') === 'onetwo');
    req.destroy();
    await until(() => m.open() === 0);
  });

  it('carries a socket’s bytes both ways once the machine took it, to either end', async () => {
    const m = await machine(() => {});
    m.server.on('upgrade', (_req, socket: Socket) => {
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n');
      socket.on('data', (chunk) => socket.write(`echo ${chunk.toString()}`)).on('error', () => {});
    });
    const { socket, seen } = await tunnel(m.proxy, 'localhost:5173');
    await until(() => seen.text.includes('200'));
    socket.write('GET /hmr HTTP/1.1\r\nHost: localhost:5173\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n');
    await until(() => seen.text.includes('101'));
    socket.write('hi');
    await until(() => seen.text.endsWith('echo hi'));
    socket.end();
    await until(() => m.open() === 0);
  });

  it('carries a large answer whole, at the reader’s pace', async () => {
    const big = 'x'.repeat(3_000_000);
    const m = await machine((_req, _body, res) => res.end(big));
    expect((await through(m.proxy, 'http://localhost:5173/big')).body.length).toBe(big.length);
  });
});

describe('joinedEnds', () => {
  it('gives what was written before an end is closed to the other, and nothing after a reset', async () => {
    const one = joinedEnds();
    let text = '';
    one.near.write('last');
    one.near.end(() => one.near.destroy());
    await new Promise((resolve) => setTimeout(resolve, 5));
    await new Promise((resolve) => one.far.on('data', (chunk: Buffer) => (text += chunk.toString())).on('end', resolve));
    expect(text).toBe('last');
    const two = joinedEnds();
    const closed = new Promise((resolve) => two.far.on('close', () => resolve('closed')));
    two.near.resetAndDestroy();
    expect(await closed).toBe('closed');
    const three = joinedEnds();
    const near = new Promise((resolve) => three.near.on('close', () => resolve('closed')));
    three.far.destroy();
    expect(await near).toBe('closed');
  });
});

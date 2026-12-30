// The way from the in-app browser's pages of another machine to that machine (RW9 F5, docs/protocol/folder-binding.md,
// "Pages"). A page of the machine keeps the address its server knows (`http://localhost:5173`), and its storage's
// Chromium session sends everything on a loopback host through this HTTP proxy, whose connections go to the machine's own
// loopback over its link (src/main/lane-b/remote-forward.ts). One proxy per machine storage, so the port it was reached on
// says which machine is meant.
//
// - It listens on this Mac's 127.0.0.1, where every program here can reach it, so it answers only a request that carries
//   the secret made at this start (`credentials`, which Chromium asks for through Electron's `login`); any other gets 407.
// - It reaches only the ports `allowed` names at that moment: the rule in forwarded.ts opened them for a tab. Every other
//   connection is reset, as one is that the machine refuses.
// - http arrives in absolute form, each request over a connection of its own to the machine, streamed both ways; https and
//   WebSockets arrive as CONNECT and are carried as bytes.
import { randomBytes } from 'node:crypto';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Duplex } from 'node:stream';
import { loopbackPort } from '@shared/machine/loopback-link';
import type { NearEnd } from '../lane-b/remote-forward';

export interface MachineProxyDeps {
  allowed(port: number): boolean;
  connect(port: number, near: NearEnd, opened?: () => void): void;
}
export interface Credentials {
  username: string;
  password: string;
}
export interface MachineProxy {
  readonly port: number;
  readonly credentials: Credentials;
  close(): void;
}

/** What concerns one connection alone (RFC 9110 §7.6.1), and the proxy's own. */
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authorization', 'proxy-authenticate', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

/** The headers as they came, repeated ones and their order included, without the hop's own. */
function carried(message: IncomingMessage): string[] {
  const named = new Set((message.headers.connection ?? '').split(',').map((name) => name.trim().toLowerCase()));
  const kept: string[] = [];
  for (let i = 0; i < message.rawHeaders.length; i += 2) {
    const name = message.rawHeaders[i]!.toLowerCase();
    if (!HOP_BY_HOP.has(name) && !named.has(name)) kept.push(message.rawHeaders[i]!, message.rawHeaders[i + 1]!);
  }
  return kept;
}

/** One end of a connection inside this process: what is written to one is read from the other, at the reader's pace. */
class End extends Duplex {
  far!: End;
  #written: (() => void) | null = null;
  override _read(): void {
    const { far } = this;
    const done = far.#written;
    far.#written = null;
    done?.();
  }
  override _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void): void {
    if (this.far.destroyed || this.far.push(chunk)) done();
    else this.#written = done;
  }
  override _final(done: () => void): void {
    if (!this.far.destroyed) this.far.push(null);
    done();
  }
  override _destroy(error: Error | null, done: (error: Error | null) => void): void {
    done(error);
    const waiting = this.far.#written; // what the other end still writes has nobody to read it
    this.far.#written = null;
    waiting?.();
    if (error !== null || !this.writableFinished) this.far.destroy(error ?? undefined); // else what was written is still to be read there
  }
  resetAndDestroy(): this {
    this.far.destroy(Object.assign(new Error('the connection was reset'), { code: 'ECONNRESET' }));
    return this.destroy();
  }
}

/** Two joined ends: `near` for the machine's side, `far` for whoever speaks to it. */
export function joinedEnds(): { near: NearEnd; far: Duplex } {
  const near = new End({ allowHalfOpen: false }); // as a listener's socket: the other side's end is its own
  const far = new End();
  near.far = far;
  far.far = near;
  for (const end of [near, far]) end.on('error', () => {}); // heard as `close`
  return { near, far };
}

export async function startMachineProxy({ allowed, connect }: MachineProxyDeps): Promise<MachineProxy> {
  const credentials: Credentials = { username: 'maws', password: randomBytes(24).toString('hex') };
  const secret = `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')}`;
  const CHALLENGE = { 'proxy-authenticate': 'Basic realm="maws"', 'content-length': '0' };
  const known = (req: IncomingMessage) => req.headers['proxy-authorization'] === secret;

  function forward(req: IncomingMessage, res: ServerResponse): void {
    if (!known(req)) {
      res.writeHead(407, CHALLENGE);
      return void res.end();
    }
    const url = req.url ?? '';
    const port = /^http:/i.test(url) ? loopbackPort(url) : null;
    if (port === null || !allowed(port)) return void req.socket.resetAndDestroy();
    const { pathname, search } = new URL(url);
    const { near, far } = joinedEnds();
    let answered = false;
    // Heard from before `connect`, which may refuse at once: http takes a socket up a tick later, and says nothing of one closed by then.
    far.once('close', () => {
      if (!answered) req.socket.resetAndDestroy();
    });
    connect(port, near);
    const there = request({ createConnection: () => far, method: req.method, path: pathname + search, headers: carried(req) as unknown as Record<string, string>, setHost: false });
    there.on('response', (answer) => {
      answered = true;
      res.sendDate = false;
      res.writeHead(answer.statusCode ?? 502, answer.statusMessage, carried(answer));
      res.flushHeaders(); // an event stream is open before its first event
      answer.on('error', () => req.socket.resetAndDestroy());
      answer.pipe(res);
    });
    there.on('error', () => req.socket.resetAndDestroy());
    res.once('close', () => far.destroy());
    req.pipe(there);
  }

  const server = createServer({ keepAliveTimeout: 60_000, requestTimeout: 0 }, forward);
  server.on('connect', (req, socket, head) => {
    const end = socket as NearEnd; // net's own socket: this server is no TLS one
    end.on('error', () => {});
    end.on('end', () => end.end()); // http's sockets stay half open by themselves
    if (!known(req)) return void end.write(`HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: ${CHALLENGE['proxy-authenticate']}\r\nContent-Length: 0\r\n\r\n`, () => end.end());
const port = loopbackPort(`http://${req.url ?? ''}`); // an authority, its port always written
    if (port === null || !allowed(port)) return void end.resetAndDestroy();
    if (head.length > 0) end.unshift(head);
    connect(port, end, () => void end.write('HTTP/1.1 200 Connection Established\r\n\r\n'));
  });
  server.on('clientError', (_error, socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => (server.off('error', reject), resolve()));
  });
  return {
    port: (server.address() as AddressInfo).port,
    credentials,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

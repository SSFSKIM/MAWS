// The browser specs' rig (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M1's mechanism, built in
// M2): a real Chromium at the site's own `https` origin, served from this machine.
//   - A certificate made at run time for the fixture's hosts (never committed: a private key in a public repository trips
//     the mirror's scan), which Chromium is told to take by its key (`--ignore-certificate-errors-spki-list`), so the page
//     has no certificate error and WebAuthn, a `__Host-` cookie and a service worker all work.
//   - One `https` listener for the three hosts, each name mapped *with its port* to the listener's (`--host-resolver-rules`),
//     so each origin is exactly `https://<host>` with no port in it: `site.test` (the site's Worker), `frames.test` (the
//     frame host's) and `other.test`, a third site's blank page for what frames the site or calls it from elsewhere.
//   - For the site it plays Access's part, as desk-hub/local/proxy.ts does over HTTP: it signs the member's assertion onto
//     each request (none once `as(null)`), and drops what a client sent in Access's place. The frame host is not behind
//     Access. It dispatches into the hub's own Miniflare under the URL the browser asked for (e2e/hub.ts), and couples a
//     WebSocket.
//   - It keeps every request it was sent, for a spec to read what reached which host.
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import type { Duplex } from 'node:stream';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runnerImport } from 'vite';
import { WebSocketServer, type WebSocket as NodeSocket } from 'ws';
import type { RigHub } from './hub';

export const SITE = 'https://site.test';
export const FRAMES = 'https://frames.test';
export const OTHER = 'https://other.test';
const HOSTS = ['site.test', 'frames.test', 'other.test'];

export type RigRequest = { host: string; method: string; path: string; headers: Record<string, string>; body: Buffer };
/** An answer the rig makes itself, before the hub is asked. */
export type OwnAnswer = { status: number; headers?: Record<string, string | string[]>; body?: string };

export type Rig = {
  /** Chromium's flags for the certificate and the hosts. */
  args: string[];
  /** Every request the listener was sent, in order. */
  requests: RigRequest[];
  /** Whom Access signs the site's requests in as from now on; null for no one. */
  as(email: string | null): void;
  /** Answers the requests `own` takes, before the hub is asked (a spec's own observation); null to stop. */
  answer(own: ((request: RigRequest) => OwnAnswer | null) | null): void;
  /** Hands the WebSocket upgrades `to` names, at the URL it answers, to the hub's Miniflare in place of the site's URL
   * (a test endpoint for the bridge itself, `testSockets`); null to stop. */
  upgradeTo(to: ((request: RigRequest) => string | null) | null): void;
  /** The bridge's test endpoint (e2e/hub.ts): echoes, and closes with the code it is sent. */
  testSockets: string;
  hub: RigHub['hub'];
  close(): Promise<void>;
};

const OTHER_PAGE = '<!doctype html><html><head><meta charset="utf-8"><title>other</title></head><body></body></html>';
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'host', 'content-length']);
// What a browser may send that Access would not pass on as it came (desk-hub/local/proxy.ts's list).
const ACCESS_OWN = new Set(['cf-access-jwt-assertion', 'cf-access-client-id', 'cf-access-client-secret', 'x-desk-standin-user']);

/** A certificate for the three hosts and its key, and the base64 SHA-256 of its public key, Chromium's way to name it. */
function certificate(dir: string): { key: string; cert: string; spki: string } {
  const config = join(dir, 'openssl.cnf');
  writeFileSync(
    config,
    [
      '[req]',
      'distinguished_name = dn',
      'x509_extensions = leaf',
      'prompt = no',
      '[dn]',
      'CN = site.test',
      '[leaf]',
      `subjectAltName = ${HOSTS.map((host) => `DNS:${host}`).join(',')}`,
      'basicConstraints = critical,CA:FALSE',
      'keyUsage = critical,digitalSignature',
      'extendedKeyUsage = serverAuth',
      '',
    ].join('\n'),
  );
  const keyPath = join(dir, 'key.pem');
  const certPath = join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '2', '-config', config], { stdio: 'pipe' });
  const cert = readFileSync(certPath, 'utf8');
  const spkiDer = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  return { key: readFileSync(keyPath, 'utf8'), cert, spki: createHash('sha256').update(spkiDer).digest('base64') };
}

function headersOf(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const name = req.rawHeaders[i].toLowerCase();
    out[name] = name in out ? `${out[name]}, ${req.rawHeaders[i + 1]}` : req.rawHeaders[i + 1];
  }
  return out;
}

async function bodyOf(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

export async function startRig(): Promise<Rig> {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-web-rig-'));
  const { module } = await runnerImport<typeof import('./hub')>(resolve(import.meta.dirname, 'hub.ts'), { configFile: false, logLevel: 'error' });
  const started = await module.startHub();
  const { hub } = started;
  const requests: RigRequest[] = [];
  // The org's admin: the member the rig signs Access's assertion for unless told.
  let identity: string | null = module.ADMIN;
  let own: ((request: RigRequest) => OwnAnswer | null) | null = null;
  let upgradeTo: ((request: RigRequest) => string | null) | null = null;
  const sockets = new Set<Duplex>();

  /** The headers the hub's Miniflare is handed for a request to `host`: the browser's, with Access's part played. */
  const forwarded = async (host: string, headers: Record<string, string>): Promise<Record<string, string>> => {
    const out: Record<string, string> = {};
    for (const [name, value] of Object.entries(headers)) if (!HOP_BY_HOP.has(name) && !ACCESS_OWN.has(name) && !name.startsWith('sec-websocket-')) out[name] = value;
    if (host === 'site.test' && identity !== null) out['cf-access-jwt-assertion'] = await hub.standin.person(identity);
    return out;
  };

  const write = (res: ServerResponse, answer: OwnAnswer) => {
    res.writeHead(answer.status, answer.headers);
    res.end(answer.body ?? '');
  };

  const serve = async (req: IncomingMessage, res: ServerResponse) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    const request: RigRequest = { host, method: req.method ?? 'GET', path: req.url ?? '/', headers: headersOf(req), body: await bodyOf(req) };
    requests.push(request);
    const mine = own?.(request) ?? null;
    if (mine) return write(res, mine);
    if (host === 'other.test') return write(res, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: OTHER_PAGE });
    if (host !== 'site.test' && host !== 'frames.test') return write(res, { status: 421, body: 'not a host of the rig' });
    const response = (await hub.mf().dispatchFetch(`https://${host}${request.path}`, {
      method: request.method,
      headers: await forwarded(host, request.headers),
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
      redirect: 'manual',
    })) as unknown as Response;
    const headers: Record<string, string | string[]> = {};
    // The body is read decoded, so its encoding and length are the listener's own to write.
    response.headers.forEach((value, name) => {
      if (name !== 'set-cookie' && name !== 'content-encoding' && name !== 'content-length' && name !== 'transfer-encoding') headers[name] = value;
    });
    const cookies = response.headers.getSetCookie();
    if (cookies.length > 0) headers['set-cookie'] = cookies;
    res.writeHead(response.status, headers);
    res.end(Buffer.from(await response.arrayBuffer()));
  };

  const { key, cert, spki } = certificate(dir);
  const server = createServer({ key, cert }, (req, res) => {
    void serve(req, res).catch((error: unknown) => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
      res.end(`rig: ${String(error)}`);
    });
  });
  const upgrades = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => {});
    void (async () => {
      const host = (req.headers.host ?? '').replace(/:\d+$/, '');
      const request: RigRequest = { host, method: req.method ?? 'GET', path: req.url ?? '/', headers: headersOf(req), body: Buffer.alloc(0) };
      requests.push(request);
      if (host !== 'site.test') return socket.end('HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n');
      const headers = await forwarded(host, headersOf(req));
      headers.upgrade = 'websocket';
      const target = upgradeTo?.(request) ?? `https://${host}${request.path}`;
      const response = (await hub.mf().dispatchFetch(target, { headers })) as unknown as Response & {
        webSocket: (WebSocket & { accept(): void }) | null;
      };
      const hubSide = response.webSocket;
      if (response.status !== 101 || !hubSide) {
        const body = Buffer.from(await response.arrayBuffer());
        const lines = [`HTTP/1.1 ${response.status} ${response.statusText || 'Refused'}`, `content-type: ${response.headers.get('content-type') ?? 'text/plain'}`, `content-length: ${body.length}`, 'connection: close'];
        socket.end(Buffer.concat([Buffer.from(`${lines.join('\r\n')}\r\n\r\n`), body]));
        return;
      }
      // Coupled as Miniflare couples its own (its dispatch's socket bridge): a close with no code (1005) is passed on as one
      // with none, and an abnormal end (1006), which no close frame may carry, ends the other side at once; every other
      // code and reason as it came. The hub's close codes (the feed's 4403) reach the page through here.
      upgrades.handleUpgrade(req, socket, head, (browserSide: NodeSocket) => {
        hubSide.accept();
        hubSide.addEventListener('message', (event) => browserSide.send(event.data as string | ArrayBuffer));
        hubSide.addEventListener('close', (event) => {
          if (event.code === 1005) browserSide.close();
          else if (event.code === 1006) browserSide.terminate();
          else browserSide.close(event.code, event.reason);
        });
        browserSide.on('message', (data, binary) => hubSide.send(binary ? (data as Buffer) : data.toString()));
        browserSide.on('error', () => {}); // its close follows
        browserSide.on('close', (code, reason) => {
          try {
            if (code === 1005 || code === 1006) hubSide.close();
            else hubSide.close(code, reason.toString());
          } catch {
            // the hub's side closed already
          }
        });
      });
    })().catch(() => socket.destroy());
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  return {
    args: [`--ignore-certificate-errors-spki-list=${spki}`, `--host-resolver-rules=${HOSTS.map((host) => `MAP ${host}:443 127.0.0.1:${port}`).join(',')}`],
    requests,
    as: (email) => void (identity = email),
    answer: (handler) => void (own = handler),
    upgradeTo: (to) => void (upgradeTo = to),
    testSockets: module.TEST_SOCKETS,
    hub,
    async close() {
      upgrades.close();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((done) => server.close(() => done()));
      await started.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

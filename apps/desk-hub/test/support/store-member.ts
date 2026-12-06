// A scripted member for the hosted store's suites (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M2): a
// member of the suite's org with a Mac (a native device, whose channel key signs the app's requests) and a browser
// paired to the hosted site (a `web-cards` device whose passkey, a software authenticator, certifies a session key at
// each sign-in). It reads the store by either way in:
//   - the app's, through the stand-in's proxy like every suite's request, each carrying its proof (`X-Store-Request`);
//   - the browser's, dispatched to the Worker in Miniflare under the site's own URL (`https://site.test/...`) with an
//     assertion the stand-in signs for the member and the headers a browser sends, as the site's Worker forwards it:
//     the proxy readdresses a request to a loopback URL, and the Worker's guard compares a socket's `Origin` with it.
// It presses as either signer: the Mac's channel key (the app's), or the session key its browser's passkey certified
// (the site's page's), and uploads the files a press brings.
import {
  certificateDigest,
  encodeStoreRequest,
  generateSigningKey,
  signPress,
  signStoreRequest,
  signStoreSession,
  storeCancelPath,
  storePressesPath,
  storePressPath,
  storeUploadPath,
  type CertifiedKey,
  type Hex64,
  type Press,
  type PressCertificate,
  type SigningKey,
  type StoreRequestProof,
  type StoreSessionClaim,
  type UnsignedPress,
} from 'org-protocol';
import { SoftwareAuthenticator } from 'org-protocol/test-support';
import { createHash } from 'node:crypto';
import { ORG, type LocalHub } from './local';
import { endorsed, memberId, newDevice, type TestDevice } from './org';
import type { TestOrg } from './rl1';

export const SITE = 'site.test';
export const SITE_ORIGIN = `https://${SITE}`;
const DAY_MS = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const hex = (text: string) => createHash('sha256').update(text).digest('hex');

export type Way = 'app' | 'browser';
/** An answer: its status, its JSON body (or its text when it is none), and its headers. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each suite reads the body as the route's shape
export type Answered = { status: number; body: any; headers: Headers };
type SocketLike = {
  send(text: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(type: 'close', listener: (event: { code: number; reason: string }) => void): void;
};

/** A feed socket: every frame it was sent, and how it closed. */
export class Feed {
  readonly frames: Array<Record<string, unknown>> = [];
  readonly texts: string[] = [];
  closed: { code: number; reason: string } | null = null;

  constructor(private readonly socket: SocketLike) {
    socket.addEventListener('message', (event: { data: unknown }) => {
      const text = String(event.data);
      this.texts.push(text);
      try {
        this.frames.push(JSON.parse(text) as Record<string, unknown>);
      } catch {
        // `pong`
      }
    });
    socket.addEventListener('close', (event: { code: number; reason: string }) => (this.closed = { code: event.code, reason: event.reason }));
  }

  send(text: string): void {
    this.socket.send(text);
  }

  /** Waits until a frame `predicate` takes arrives after `from`. */
  async next(predicate: (frame: Record<string, unknown>) => boolean, what: string, from = 0, ms = 5000): Promise<Record<string, unknown>> {
    const deadline = Date.now() + ms;
    for (;;) {
      const found = this.frames.slice(from).find(predicate);
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms; got ${JSON.stringify(this.frames.slice(-5))}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  /** Waits until the socket closed, and answers how. A close the Registry began reaches a client on the local runtime about
   * ten seconds after it is sent (seen on the gate's runner: 10 to 14 s), so the wait is longer than a frame's. */
  async ended(ms = 20_000): Promise<{ code: number; reason: string }> {
    const deadline = Date.now() + ms;
    while (this.closed === null) {
      if (Date.now() > deadline) throw new Error(`the feed did not close within ${ms} ms`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return this.closed;
  }

  close(): void {
    try {
      this.socket.close(1000, 'done');
    } catch {
      // closed already
    }
  }
}

export class StoreMember {
  /** The session cookie's token, once signed in. */
  token: string | null = null;

  private constructor(
    readonly org: TestOrg,
    readonly email: string,
    readonly id: string,
    /** The member's Mac: its channel key signs the app's requests. */
    readonly mac: TestDevice,
    /** The browser paired to the hosted site, its passkey, and the key it signs in with. */
    readonly browser: TestDevice,
    readonly passkey: SoftwareAuthenticator,
    readonly sessionKey: SigningKey,
  ) {}

  get hub(): LocalHub {
    return this.org.hub;
  }

  /** The org's admin, its root device the Mac, with a browser paired to the site added (endorsed by the Mac). */
  static async owner(org: TestOrg): Promise<StoreMember> {
    const { device, authenticator } = await pairedBrowser(`${org.admin.slice(0, 8)}-browser`);
    const browser = await endorsed(ORG, org.admin, device, org.device);
    await org.accept((s) => s.members.find((m) => m.id === org.admin)!.devices.push(browser.device));
    const email = org.head.state.members.find((m) => m.id === org.admin)!.email;
    return new StoreMember(org, email, org.admin, org.device, browser, authenticator, await generateSigningKey());
  }

  /** A new member of the org, `role` (a member unless said), with a Mac and a browser paired to the site. */
  static async join(org: TestOrg, email: string, role: 'admin' | 'member' = 'member'): Promise<StoreMember> {
    const id = memberId();
    const mac = await newDevice(`${id.slice(0, 8)}-mac`);
    const { device: browser, authenticator } = await pairedBrowser(`${id.slice(0, 8)}-browser`);
    await org.accept((s) => s.members.push({ id, email, role, devices: [mac.device, browser.device] }));
    return new StoreMember(org, email, id, mac, browser, authenticator, await generateSigningKey());
  }

  /** A certificate for the session key, from a minute ago for thirty days unless `fields` say otherwise. */
  certificate(fields: Partial<PressCertificate> = {}): PressCertificate {
    const from = Date.now() - 60_000;
    return { v: 1, org: ORG, member: this.id, key: this.sessionKey.pub, from: iso(from), until: iso(from + 30 * DAY_MS), ...fields };
  }

  /** The certificate with its passkey's assertion, as the site's page has the browser make it. */
  async certify(certificate = this.certificate(), passkey = this.passkey): Promise<CertifiedKey> {
    return { certificate, assertion: await passkey.assert(await certificateDigest(certificate), `https://${passkey.rpId}`) };
  }

  /** A request as the browser sends it from the site's page, with its session cookie (unless `cookie` says another, or
   * null for none), `Sec-Fetch-Site` and, but on a GET, the page's `Origin`; `as` signs Access's assertion for another. */
  async browserFetch(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string | null>; cookie?: string | null; as?: string } = {}): Promise<Answered> {
    const method = init.method ?? (init.body === undefined ? 'GET' : 'POST');
    const cookie = init.cookie === undefined ? this.token : init.cookie;
    const headers: Record<string, string> = {
      'Cf-Access-Jwt-Assertion': await this.hub.standin.person(init.as ?? this.email),
      'Sec-Fetch-Site': 'same-origin',
      'Sec-Fetch-Mode': 'cors',
      ...(method === 'GET' ? {} : { Origin: SITE_ORIGIN }),
      ...(cookie ? { Cookie: `__Host-store-session=${cookie}` } : {}),
      ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
    };
    for (const [name, value] of Object.entries(init.headers ?? {})) {
      if (value === null) delete headers[name];
      else headers[name] = value;
    }
    const response = await this.hub.mf().dispatchFetch(`${SITE_ORIGIN}${path}`, {
      method,
      headers,
      body: init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body),
    });
    return answered(response as unknown as Response);
  }

  /** A request as the MAWS app sends it: through the stand-in as this member, carrying a proof by the Mac's channel key
   * of this method, path and body, signed now, with `proof` laid over it (`key` signs in place of the Mac's). */
  async appFetch(path: string, init: { method?: string; body?: unknown; proof?: Partial<Omit<StoreRequestProof, 'sig'>>; key?: SigningKey; as?: string; headers?: Record<string, string> } = {}): Promise<Answered> {
    const method = init.method ?? (init.body === undefined ? 'GET' : 'POST');
    const text = init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body);
    const proof = await this.proof({ method, path, body: text === undefined ? null : hex(text), ...init.proof }, init.key);
    const response = await this.hub.fetchAs(init.as ?? this.email, path, { method, body: text, headers: { 'X-Store-Request': encodeStoreRequest(proof), ...init.headers } });
    return answered(response);
  }

  /** A proof of a request by the Mac's channel key (or `key`), signed now unless `fields` say when. */
  proof(fields: Partial<Omit<StoreRequestProof, 'sig'>> & { path: string }, key: SigningKey = this.mac.channel): Promise<StoreRequestProof> {
    return signStoreRequest({ v: 1, org: ORG, member: this.id, device: this.mac.device.id, at: iso(Date.now()), method: 'GET', body: null, ...fields }, key);
  }

  /** A request by either way in. */
  fetch(way: Way, path: string, init: { method?: string; body?: unknown } = {}): Promise<Answered> {
    return way === 'app' ? this.appFetch(path, init) : this.browserFetch(path, init);
  }

  /** A press for the machine `machine`, not yet signed: a task's done by this member, signed now, with `fields` over it.
   * Its key and its line's key are fresh. */
  unsigned(machine: string, fields: Partial<UnsignedPress> = {}): UnsignedPress {
    const key = crypto.randomUUID();
    return {
      v: 1,
      key,
      org: ORG,
      machine,
      member: this.id,
      device: this.mac.device.id,
      kind: 'task',
      record: 't-1',
      bound: null,
      lines: [{ key: crypto.randomUUID(), act: 'done', task: 't-1', revision: 1 }],
      bytes: [],
      signed: iso(Date.now()),
      ...fields,
    };
  }

  /** A press signed as the app signs one (`mac`: the Mac's channel key) or as the site's page does (`browser`: the session
   * key, carrying the certificate its passkey made, `certified` unless given). */
  async press(signer: 'mac' | 'browser', machine: string, fields: Partial<UnsignedPress> = {}, certified?: CertifiedKey): Promise<Press> {
    if (signer === 'mac') return signPress(this.unsigned(machine, fields), this.mac.channel);
    return signPress(this.unsigned(machine, { device: this.browser.device.id, ...fields }), this.sessionKey, certified ?? (await this.certify()));
  }

  /** Sends a press by a way in: the app's carries one its Mac signed, the browser's one its session key signed. */
  send(way: Way, press: unknown): Promise<Answered> {
    const machine = (press as { machine: string }).machine;
    return this.fetch(way, storePressesPath(machine), { method: 'POST', body: { v: 1, press } });
  }

  /** A press's fate, by its key. */
  fate(way: Way, machine: string, key: string): Promise<Answered> {
    return this.fetch(way, storePressPath(machine, key));
  }

  /** Cancels a press. */
  cancel(way: Way, machine: string, key: string): Promise<Answered> {
    return this.fetch(way, storeCancelPath(machine, key), { method: 'POST' });
  }

  /** Uploads `bytes` for the machine under `name` (their own hash unless given), by a way in; the app's proof signs the
   * name as the body's hash, which the bucket then holds the bytes to. `headers` are added (a seam's, BUCKET_FAULT_HEADER). */
  async upload(way: Way, machine: string, bytes: Uint8Array, name: Hex64 = createHash('sha256').update(bytes).digest('hex'), headers: Record<string, string> = {}): Promise<Answered> {
    const path = storeUploadPath(machine, name);
    const body = bytes as unknown as NonNullable<RequestInit['body']>; // RequestInit, not the DOM's BodyInit: the root's Node project reads this file too
    if (way === 'browser') {
      const response = await this.hub.mf().dispatchFetch(`${SITE_ORIGIN}${path}`, {
        method: 'PUT',
        headers: {
          'Cf-Access-Jwt-Assertion': await this.hub.standin.person(this.email),
          'Sec-Fetch-Site': 'same-origin',
          'Sec-Fetch-Mode': 'cors',
          Origin: SITE_ORIGIN,
          'Content-Type': 'application/octet-stream',
          ...(this.token ? { Cookie: `__Host-store-session=${this.token}` } : {}),
          ...headers,
        },
        body: bytes as never,
      });
      return answered(response as unknown as Response);
    }
    const proof = await this.proof({ method: 'PUT', path, body: name });
    const response = await fetch(`${this.hub.url}${path}`, {
      method: 'PUT',
      headers: { 'x-desk-standin-user': this.email, 'Content-Type': 'application/octet-stream', 'X-Store-Request': encodeStoreRequest(proof), ...headers },
      body,
    });
    return answered(response);
  }

  /** A sign-in's challenge, as the page asks for one. */
  async challenge(): Promise<string> {
    const asked = await this.browserFetch('/api/store/session/challenge', { method: 'POST', cookie: null });
    if (asked.status !== 200) throw new Error(`challenge: ${asked.status} ${JSON.stringify(asked.body)}`);
    return asked.body.challenge as string;
  }

  /** A sign-in's call over a fresh challenge, the claim's fields and the certificate as given. */
  async signInCall(options: { challenge?: string; claim?: Partial<StoreSessionClaim>; certified?: CertifiedKey; key?: SigningKey } = {}) {
    const claim: StoreSessionClaim = { v: 1, org: ORG, member: this.id, challenge: options.challenge ?? (await this.challenge()), origin: SITE_ORIGIN, ...options.claim };
    return signStoreSession(claim, options.key ?? this.sessionKey, options.certified ?? (await this.certify()));
  }

  /** Signs in as the page does; on success the cookie's token is kept. `headers` and `as` change the request. */
  async signIn(options: Parameters<StoreMember['signInCall']>[0] & { headers?: Record<string, string | null>; as?: string } = {}): Promise<Answered & { cookie: string | null }> {
    const call = await this.signInCall(options);
    const signed = await this.browserFetch('/api/store/session', { method: 'POST', body: call, cookie: null, headers: options.headers, as: options.as });
    const cookie = signed.headers.get('set-cookie');
    const token = /__Host-store-session=([^;]*)/.exec(cookie ?? '')?.[1] ?? null;
    if (signed.status === 200 && token) this.token = token;
    return { ...signed, cookie };
  }

  /**
   * The feed by either way in; answers the feed, or the refusal's status.
   *   - The browser's, on the site's road (`road: 'site'`): dispatched in Miniflare under the site's URL with the site's
   *     `Origin` and no Fetch Metadata, Chromium's handshake, which the store's Origin rule is for. A server's close is
   *     seen on this road as on the next, about ten seconds after it is sent (`Feed.ended`): the close frame arrives at
   *     once, and Miniflare's client reports the close only when workerd ends the connection (measured for Fleet Web's
   *     M4, docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md).
   *   - The browser's, through the stand-in's proxy (the default): the same `Origin` and cookie, with
   *     `Sec-Fetch-Site: same-origin`, which the Worker's own guard reads before the store's rule (the proxy readdresses
   *     the request, so without it the guard would compare the site's origin with a loopback one); the store admits an
   *     upgrade by its `Origin` alone either way.
   *   - The app's, through the proxy with its proof.
   */
  async feed(way: Way, options: { origin?: string; road?: 'site' | 'proxy' } = {}): Promise<Feed | number> {
    if (way === 'browser' && options.road === 'site') {
      const response = (await this.hub.mf().dispatchFetch(`${SITE_ORIGIN}/api/store/socket`, {
        headers: {
          Upgrade: 'websocket',
          'Cf-Access-Jwt-Assertion': await this.hub.standin.person(this.email),
          Origin: options.origin ?? SITE_ORIGIN,
          ...(this.token ? { Cookie: `__Host-store-session=${this.token}` } : {}),
        },
      })) as unknown as Response & { webSocket: (WebSocket & { accept(): void }) | null };
      if (response.status !== 101 || !response.webSocket) {
        await response.text();
        return response.status;
      }
      const feed = new Feed(response.webSocket as unknown as SocketLike);
      response.webSocket.accept();
      return feed;
    }
    const headers: Record<string, string> =
      way === 'app'
        ? { 'x-desk-standin-user': this.email, 'X-Store-Request': encodeStoreRequest(await this.proof({ path: '/api/store/socket' })) }
        : {
            'x-desk-standin-user': this.email,
            Origin: options.origin ?? SITE_ORIGIN,
            'Sec-Fetch-Site': 'same-origin',
            ...(this.token ? { Cookie: `__Host-store-session=${this.token}` } : {}),
          };
    const socket = new WebSocket(`${this.hub.url.replace('http', 'ws')}/api/store/socket`, { headers } as unknown as string[]);
    const feed = new Feed(socket as unknown as SocketLike);
    const opened = await new Promise<boolean>((resolve) => {
      socket.addEventListener('open', () => resolve(true));
      socket.addEventListener('error', () => resolve(false));
    });
    return opened ? feed : 403;
  }
}

/** A browser of the hosted site: a `web-cards` device whose passkey's relying party is the site. */
async function pairedBrowser(id: string): Promise<{ device: TestDevice; authenticator: SoftwareAuthenticator }> {
  const base = await newDevice(id, 'web-cards');
  const credential = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
  const authenticator = new SoftwareAuthenticator(await generateSigningKey(), credential, SITE, 'none');
  return { device: { ...base, device: { ...base.device, passkey: authenticator.passkey } }, authenticator };
}

async function answered(response: Response): Promise<Answered> {
  const text = await response.text();
  let body: unknown = text;
  try {
    body = text === '' ? null : JSON.parse(text);
  } catch {
    // a file's bytes, read as text
  }
  return { status: response.status, body, headers: response.headers };
}

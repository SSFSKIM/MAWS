// A browser at the site's origin for the suites on workerd (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-
// web.md, M4): the page's own transport (src/store/client.ts's `StoreTransport`) over the hub's Miniflare, dispatched
// under the site's URL so that every request crosses the site's Worker, with what a browser adds on the site's page and
// Access adds in front of it: the member's assertion, `Sec-Fetch-Site: same-origin`, the page's `Origin` but on a GET,
// and the cookies the answers set, kept as a browser keeps them. The feed's upgrade carries `Origin` and no Fetch
// Metadata, Chromium's handshake. A suite can sign Access in as another member (`as`), make requests fail as a site out
// of reach does (`unreachable`), and end Access's own session, whose every request is then redirected to its sign-in
// (`accessLapsed`).
import type { LocalHub } from '../../../desk-hub/test/support/local';
import type { FeedSocket, StoreTransport } from '@shared/store-client/client';
import { SITE_ORIGIN } from './site';

type Asked = { method: string; path: string };
type MiniflareSocket = {
  accept(): void;
  send(text: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(type: 'close', listener: (event: { code: number }) => void): void;
};

export class SuiteBrowser {
  /** The cookies the site's answers set, by name. */
  readonly cookies = new Map<string, string>();
  /** Every request asked, in order. */
  readonly asked: Asked[] = [];
  /** Whom Access signs the requests in as. */
  as: string;
  /** Requests this takes fail as the network fails, before they leave. */
  unreachable: ((asked: Asked) => boolean) | null = null;
  /** Access's own session ended: every request is answered with a redirect to its sign-in, before the site sees it. */
  accessLapsed = false;

  constructor(
    private readonly hub: LocalHub,
    as: string,
  ) {
    this.as = as;
  }

  /** The session's cookie, as the browser holds it now. */
  get session(): string | undefined {
    return this.cookies.get('__Host-store-session');
  }

  readonly transport: StoreTransport = {
    fetch: async (path, init) => {
      const method = init.method ?? 'GET';
      const asked = { method, path };
      this.asked.push(asked);
      if (this.unreachable?.(asked)) throw new TypeError('Failed to fetch');
      if (this.accessLapsed) return new Response(null, { status: 302, headers: { Location: 'https://access.test/login' } });
      const headers = new Headers(init.headers);
      headers.set('Cf-Access-Jwt-Assertion', await this.hub.standin.person(this.as));
      headers.set('Sec-Fetch-Site', 'same-origin');
      headers.set('Sec-Fetch-Mode', 'cors');
      if (method !== 'GET' && method !== 'HEAD') headers.set('Origin', SITE_ORIGIN);
      if (this.cookies.size > 0) headers.set('Cookie', this.#cookieHeader());
      const response = (await this.hub.mf().dispatchFetch(`${SITE_ORIGIN}${path}`, {
        method,
        headers: Object.fromEntries(headers),
        body: init.body as never,
        redirect: 'manual',
      })) as unknown as Response;
      this.#keep(response.headers.getSetCookie());
      return response;
    },

    connect: async (path) => {
      this.asked.push({ method: 'GET', path });
      if (this.unreachable?.({ method: 'GET', path })) throw new TypeError('the socket did not open');
      const response = (await this.hub.mf().dispatchFetch(`${SITE_ORIGIN}${path}`, {
        headers: {
          Upgrade: 'websocket',
          'Cf-Access-Jwt-Assertion': await this.hub.standin.person(this.as),
          Origin: SITE_ORIGIN,
          ...(this.cookies.size > 0 ? { Cookie: this.#cookieHeader() } : {}),
        },
      })) as unknown as Response & { webSocket: MiniflareSocket | null };
      const socket = response.webSocket;
      if (response.status !== 101 || socket === null) {
        await response.text();
        throw new TypeError(`the socket was refused ${response.status}`);
      }
      socket.accept();
      return {
        send: (text) => socket.send(text),
        close: () => {
          try {
            socket.close(1000, 'done');
          } catch {
            // closed already
          }
        },
        listen: (on) => {
          socket.addEventListener('message', (event) => on.message(String(event.data)));
          socket.addEventListener('close', (event) => on.closed(event.code));
        },
      } satisfies FeedSocket;
    },
  };

  #cookieHeader(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  /** Each `Set-Cookie` as a browser takes it: kept, or dropped when it expires at once. */
  #keep(cookies: string[]): void {
    for (const cookie of cookies) {
      const [pair, ...attributes] = cookie.split(';').map((part) => part.trim());
      const at = pair.indexOf('=');
      const name = pair.slice(0, at);
      const expires = attributes.find((a) => /^expires=/i.test(a))?.slice('expires='.length);
      const maxAge = attributes.find((a) => /^max-age=/i.test(a))?.slice('max-age='.length);
      const gone = (maxAge !== undefined && Number(maxAge) <= 0) || (expires !== undefined && Date.parse(expires) <= Date.now());
      if (gone) this.cookies.delete(name);
      else this.cookies.set(name, pair.slice(at + 1));
    }
  }
}

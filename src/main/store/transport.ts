// How the app's main process reaches the hosted store (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section
// 1): the shared client's `StoreTransport` (src/shared/store-client/client.ts) over the hub the org session holds, each
// request carrying the session's headers and a proof of itself signed with this device's channel key. A proof is made at
// the request it rides on, over that request's own method, path with query and body, and never kept.
//
// What each answer says of the way to the hub is told to `on` as it comes, apart from what the client makes of it: that
// the hub answered; that it did not, and why; or that it no longer takes this device. Who answered matters, as it does to
// src/main/org/hub-client.ts: only the Worker's answers carry `X-Desk-Build`, and a `401`, `403` or redirect without it is
// Access's, whose sign-in has ended. Such an answer reaches the client as the redirect the client reads as that.
//
// Nothing logged here names more than a path and a status.
import { encodeStoreRequest, signStoreRequest, STORE_REQUEST_HEADER } from '../../../apps/org-protocol/src/index.ts';
import type { FeedSocket, StoreTransport } from '@shared/store-client/client';
import { BUILD_HEADER } from '../org/hub-client';
import { startPings, type Pings } from '../org/hub-socket';
import { wsSocket, type WebSocketLike } from '../org/registry-feed';
import type { SignedIn } from '../org/session';
import { orgTiming, type OrgTiming } from '../org/timing';

/** Why the hub could not be used. */
export type Unusable = 'unreachable' | 'clock' | 'refused';

export type TransportDeps = {
  /** The session this transport was made for, read at every request; null once it is no longer that. */
  current(): SignedIn | null;
  on: {
    answered(): void;
    unusable(why: Unusable): void;
    /** The hub says this device, or its member, is not in the org. */
    removed(): void;
  };
  fetch?: typeof fetch;
  socket?: (url: string, headers: Record<string, string>) => WebSocketLike;
  timing?: Partial<OrgTiming>;
  now?(): number;
  log(line: string): void;
};

/** An abnormal end the feed's own checks decided (no pong), told as a socket's own is. */
const DROPPED = 1006;

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

/** A request's body as bytes, which its proof hashes; null for none. The client sends a text or bytes, and nothing else. */
function bytesOf(body: RequestInit['body']): Uint8Array<ArrayBuffer> | null {
  if (body === undefined || body === null) return null;
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return new Uint8Array(body);
  throw new TypeError('a store call sends a text or bytes');
}

export function signedTransport(deps: TransportDeps): StoreTransport {
  const timing = orgTiming(deps.timing);
  const now = deps.now ?? Date.now;
  const doFetch = deps.fetch ?? fetch;
  const makeSocket = deps.socket ?? wsSocket;

  /** The hub's address, and what a request of `method` at `path` with `body` carries: the session's headers and its proof. */
  async function signed(method: string, path: string, body: Uint8Array<ArrayBuffer> | null): Promise<{ base: string; headers: Record<string, string> }> {
    const session = deps.current();
    if (session === null || session.hub === null) throw new Error('signed out');
    const { identity, hub } = session;
    const [headers, sha256] = await Promise.all([hub.headers(), body === null ? null : crypto.subtle.digest('SHA-256', body).then(hex)]);
    const proof = await signStoreRequest(
      { v: 1, org: identity.org, member: identity.member, device: identity.device, at: new Date(now()).toISOString(), method, path, body: sha256 },
      identity.channelKey,
    );
    if (deps.current() === null) throw new Error('signed out'); // while it was signed
    return { base: hub.url.replace(/\/+$/, ''), headers: { ...headers, [STORE_REQUEST_HEADER]: encodeStoreRequest(proof) } };
  }

  return {
    async fetch(path, init) {
      const method = init.method ?? 'GET';
      const body = bytesOf(init.body);
      const { base, headers } = await signed(method, path, body);
      let response: Response;
      try {
        response = await doFetch(`${base}${path}`, {
          method,
          headers: { ...(init.headers as Record<string, string> | undefined), ...headers },
          ...(body === null ? {} : { body }),
          redirect: 'manual',
          signal: AbortSignal.timeout(timing.FETCH_TIMEOUT_MS),
        });
      } catch (error) {
        deps.on.unusable('unreachable');
        throw error;
      }
      if (!response.headers.has(BUILD_HEADER)) {
        void response.body?.cancel().catch(() => {});
        if (response.status === 401 || response.status === 403 || (response.status >= 300 && response.status < 400) || response.type === 'opaqueredirect') {
          deps.log(`${path}: Access answered ${response.status}`);
          deps.on.unusable('refused');
          return new Response(null, { status: 303 });
        }
        deps.on.unusable('unreachable');
        throw new Error(`${response.status}, not from the hub`);
      }
      if (response.status === 401 || response.status === 403) {
        const refused = (await response.clone().json().catch(() => null)) as { error?: unknown; detail?: unknown } | null;
        if (refused?.error === 'not-a-member' || (refused?.error === 'no-session' && refused.detail === 'not-listed')) deps.on.removed();
        else if (refused?.error === 'no-session') {
          deps.log(`${path}: the hub refused the request’s proof (${String(refused.detail)})`);
          deps.on.unusable(refused.detail === 'expired' ? 'clock' : 'refused');
        } else deps.on.answered();
        return response;
      }
      // A 5xx is one object's trouble, which says nothing of the way there: the next answer does.
      if (response.status < 500) deps.on.answered();
      return response;
    },

    async connect(path) {
      const { base, headers } = await signed('GET', path, null);
      const socket = makeSocket(`${base.replace(/^http/, 'ws')}${path}`, headers);
      return new Promise<FeedSocket>((resolve, reject) => {
        let state: 'opening' | 'open' | 'over' = 'opening';
        let pings: Pings | null = null;
        let hear: Parameters<FeedSocket['listen']>[0] | null = null;
        const end = (code: number, why: string) => {
          const before = state;
          state = 'over';
          pings?.stop();
          if (before === 'opening') reject(new Error(`${path}: ${why}`));
          else if (before === 'open') hear?.closed(code);
        };
        socket.on('open', () => {
          if (state !== 'opening') return;
          state = 'open';
          pings = startPings(socket, timing, () => {
            deps.log(`the feed: no pong within ${timing.HUB_PONG_MS} ms`);
            end(DROPPED, 'no pong');
            socket.terminate();
          });
          deps.on.answered();
          resolve({
            send: () => {}, // the hub asks nothing of a reader, and a ping is the protocol's own
            close: () => {
              state = 'over';
              pings?.stop();
              socket.terminate();
            },
            listen: (on) => void (hear = on),
          });
        });
        socket.on('message', (text) => {
          if (state === 'open') hear?.message(text);
        });
        socket.on('close', (code) => end(code, `the feed closed before it opened (${code})`));
        // Its body, and so its reason, is not read: a read of the store that follows a failed opening says why.
        socket.on('refused', (status) => end(DROPPED, `the feed was answered ${status}`));
        socket.on('error', (error) => {
          if (state !== 'opening') return; // its close follows
          deps.on.unusable('unreachable');
          end(DROPPED, error.message);
        });
      });
    },
  };
}

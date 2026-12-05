// Fleet Web's site Worker (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2; the composite's D9 and
// V6). It runs first on every path (`run_worker_first`), since its headers name the frame host and its own host, which
// are deploy inputs. In this order it answers:
//   1. the manifest and the icons, to anyone: a browser fetches a manifest without the person's cookie;
//   2. nothing else without an Access assertion that verifies here, by the hub's own verifier (403): the rule matters in
//      the one state where Access is no longer in front of the host, where a header that is merely present proves nothing;
//   3. `/site.json`, the two origins it was deployed with;
//   4. under /api/ and /machine/, a fixed list handed to the hub's Worker through its service binding, the same
//      `Request` untouched (its URL, its assertion, its cookies, its Origin and Fetch Metadata, its body as a stream),
//      and everything else there a 404. Under R25 the site's origin is where the owner's acts are signed, and the hub's
//      other member routes answer Access alone: Fleet Web uses none of them, so none is reachable from here;
//   5. its built files, a navigation falling back to index.html, and never a redirect: a policy's path stops counting
//      once a request is redirected (policy.ts).
// The hub verifies every request it is handed, and answers it as it would at its own host.
import { AccessError, certsKeySource, verifyAccessAssertion, type KeySource } from '../../desk-hub/src/identity/access';
import { ORG_STATE_PATH, PENDING_DEVICES_PATH, PUSH_KEY_PATH } from 'desk-hub/protocol';
import { siteHeaders } from './policy';

/** A binding's fetch, typed with the Fetch API alone (the Workers' `Fetcher` is wider), so the page's and the suites'
 * programs read this module as the Workers' does. */
type Fetcher = { fetch(request: Request): Promise<Response> };

type SiteEnv = {
  ASSETS: Fetcher;
  HUB: Fetcher;
  HUB_ORIGIN: string;
  FRAME_ORIGIN: string;
  // The hub's own three, for verifyAccessAssertion: the site is a second destination of the hub's Access application.
  ACCESS_ISSUER: string;
  ACCESS_AUD: string;
  ACCESS_CERTS_URL: string;
};

export const SITE_INFO_PATH = '/site.json';
/** The two origins the site was deployed with: the hub it is backed by, and its frame host. */
export type SiteInfo = { v: 1; hub: string; frames: string };

/** Answered without a verified assertion: the paths the hub's Access plan bypasses on the site's host. */
export const OPEN_PATHS: readonly string[] = ['/manifest.webmanifest', '/icons/*'];

/** The hub's routes outside the store that pairing and push need before any session exists, by method. */
const OLDER_ROUTES: ReadonlyArray<readonly [method: string, path: string]> = [
  ['GET', '/api/me'], // the org and the member Access admitted
  ['GET', ORG_STATE_PATH], // a pending pairing's listing; excludeCredentials
  ['POST', PENDING_DEVICES_PATH], // the pending device (D10)
  ['GET', PUSH_KEY_PATH], // the hub's push key
];
const STORE_PREFIX = '/api/store/';

/** Whether the site hands a request to the hub: the store whole, and the four older routes; nothing else. */
export function forwards(method: string, pathname: string): boolean {
  if (pathname.startsWith(STORE_PREFIX)) return true;
  return OLDER_ROUTES.some(([m, path]) => m === method && path === pathname);
}

const isOpen = (pathname: string) => OPEN_PATHS.some((open) => (open.endsWith('/*') ? pathname.startsWith(open.slice(0, -1)) : pathname === open));
/** Paths a policy names as script, a worker or a service worker's: their file or a 404. */
const isScriptPath = (pathname: string) => pathname.startsWith('/assets/') || pathname === '/sw.js';
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

const keySources = new Map<string, KeySource>();
function keysAt(url: string): KeySource {
  let source = keySources.get(url);
  if (!source) {
    source = certsKeySource(async () => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Access certificates: ${response.status}`);
      return response.json();
    });
    keySources.set(url, source);
  }
  return source;
}

const json = (status: number, body: unknown) => Response.json(body, { status });

/** The site's own answer, with its headers laid over whatever the answer carried. */
function own(response: Response, host: string, env: SiteEnv): Response {
  const answer = new Response(response.body, response);
  for (const [name, value] of Object.entries(siteHeaders(host, env.FRAME_ORIGIN))) answer.headers.set(name, value);
  return answer;
}

/**
 * The hub's answer, its status, cookies and body as they came; a WebSocket's untouched. Every other answer carries the
 * site's policy too, beside any the hub set (a browser enforces both), and the site's other headers where the hub set
 * none of its own.
 */
function handedBack(response: Response, host: string, env: SiteEnv): Response {
  if (response.status === 101) return response;
  const answer = new Response(response.body, response);
  for (const [name, value] of Object.entries(siteHeaders(host, env.FRAME_ORIGIN))) {
    if (name === 'Content-Security-Policy') answer.headers.append(name, value);
    else if (!answer.headers.has(name)) answer.headers.set(name, value);
  }
  return answer;
}

/** A built file, a navigation's index.html where `navigable`, or a 404; a redirect the assets would answer is a 404 too. */
async function asset(request: Request, url: URL, env: SiteEnv, navigable: boolean): Promise<Response> {
  let response = await env.ASSETS.fetch(request);
  const navigation =
    navigable &&
    response.status === 404 &&
    (request.method === 'GET' || request.method === 'HEAD') &&
    !isScriptPath(url.pathname) &&
    (request.headers.get('Sec-Fetch-Mode') === 'navigate' || (request.headers.get('Accept') ?? '').includes('text/html'));
  if (navigation) {
    await response.body?.cancel();
    response = await env.ASSETS.fetch(new Request(new URL('/index.html', url), { method: request.method, headers: request.headers }));
  }
  if (REDIRECTS.has(response.status)) {
    await response.body?.cancel();
    return json(404, { error: 'not-found' });
  }
  return response;
}

export default {
  async fetch(request: Request, env: SiteEnv): Promise<Response> {
    const url = new URL(request.url);
    const { host, pathname } = url;
    if (!env.HUB_ORIGIN || !env.FRAME_ORIGIN || !env.ACCESS_ISSUER || !env.ACCESS_AUD || !env.ACCESS_CERTS_URL) {
      return own(json(503, { error: 'not-configured' }), host, env);
    }
    // An open path is its file or nothing: never the page, which no one sees without Access.
    if (isOpen(pathname)) return own(await asset(request, url, env, false), host, env);
    try {
      await verifyAccessAssertion(request.headers.get('Cf-Access-Jwt-Assertion'), { issuer: env.ACCESS_ISSUER, audience: env.ACCESS_AUD, keys: keysAt(env.ACCESS_CERTS_URL) });
    } catch (error) {
      // Not verified either way: refused, or (the certificates out of reach) not yet verifiable.
      if (error instanceof AccessError) return own(json(403, { error: 'access', reason: error.reason }), host, env);
      return own(json(503, { error: 'access-unverifiable' }), host, env);
    }
    if (pathname === SITE_INFO_PATH) return own(Response.json({ v: 1, hub: env.HUB_ORIGIN, frames: env.FRAME_ORIGIN } satisfies SiteInfo), host, env);
    if (pathname.startsWith('/api/') || pathname.startsWith('/machine/')) {
      if (!forwards(request.method, pathname)) return own(json(404, { error: 'not-found' }), host, env);
      return handedBack(await env.HUB.fetch(request), host, env);
    }
    return own(await asset(request, url, env, true), host, env);
  },
};

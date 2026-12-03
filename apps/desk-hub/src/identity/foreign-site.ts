// The guard the Worker runs before anything else on `/api/*`: whether a request comes from a browser page that is not
// the hub's own. Its own module so its rule can be tested with the headers a browser sends, which a test's fetch
// rewrites (undici sets `Sec-Fetch-Mode` itself).

/**
 * A browser tab on another site, or on a sibling host under the same registrable domain, sends the member's Access
 * cookie with its request. `workers.dev` is on the Public Suffix List, so every Worker under the account's subdomain
 * (staging among them) is the same site as this one, and SameSite does not keep them apart. Such a request could write
 * as the member, or open a socket and read their machines (a WebSocket is not held back by CORS). So the API answers a
 * browser only from its own pages:
 * - With Fetch Metadata, `same-origin` (the hub's pages and their service worker) or `none` (an address typed) pass,
 *   and so does a top-level navigation that reads (Access's return after a sign-in arrives `cross-site`): its answer
 *   is shown to the person, never handed to the page that started it.
 * - Without it (Chromium's WebSocket handshake carries none, nor does an older Safari), a browser still names its
 *   page's origin, which must be this one; an opaque `null` origin is foreign.
 * A native caller (the MAWS app, the endpoint, sminos) sends neither header and is not affected.
 */
const FOREIGN_SITES = new Set(['same-site', 'cross-site']);

export function foreignBrowser(request: Request, url: URL): boolean {
  const site = request.headers.get('Sec-Fetch-Site');
  if (site !== null) return FOREIGN_SITES.has(site) && !(request.method === 'GET' && request.headers.get('Sec-Fetch-Mode') === 'navigate');
  const origin = request.headers.get('Origin');
  return origin !== null && origin !== url.origin;
}

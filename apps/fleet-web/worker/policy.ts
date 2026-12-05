// The headers of Fleet Web's two Workers (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2 and
// "Interfaces"; the composite's D9 and V6). The site's policy names its own build's two script paths, never the origin:
// the store's files are served on the same origin, under /api/store/, with the type a machine gave them, and under
// 'self' such a file could be loaded as a script, a worker or a service worker and would then press as the owner. A
// policy's path stops counting once a request is redirected, so the site answers /assets/… and /sw.js with the file or
// a 404, never a redirect (site.ts). Runtime-neutral: the site's suites and its deploy read these as the Workers do.
// The frame's policy is B7's one constant, imported by path as the Workers bundle the hub's shared code, so the frame
// host serves a block under exactly the policy every other surface does.
import { SEALED_FRAME_POLICY } from '../../../src/shared/sealed-frame/policy';

/** On every answer the site's Worker makes itself (`host`: the site's own, `frameOrigin`: the frame host's origin). */
export function siteHeaders(host: string, frameOrigin: string): Record<string, string> {
  const own = `https://${host}`;
  const policy = [
    "default-src 'none'",
    `script-src ${own}/assets/`,
    `worker-src ${own}/sw.js`,
    `style-src ${own}/assets/ 'unsafe-inline'`,
    `font-src ${own}/assets/ data:`,
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    `connect-src 'self' wss://${host}`,
    `frame-src ${frameOrigin}`,
    `manifest-src ${own}/manifest.webmanifest`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
  return {
    'Content-Security-Policy': policy,
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cache-Control': 'no-store',
  };
}

/** On the frame host's one document: the frame's policy, framed by the site alone. No X-Frame-Options, which cannot
 * name an origin, and nothing of the site's policy. */
export function frameHeaders(siteOrigin: string): Record<string, string> {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `${SEALED_FRAME_POLICY}; frame-ancestors ${siteOrigin}`,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  };
}

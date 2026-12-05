// Fleet Web's two Workers for its suites on workerd and its browser rig (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md,
// M2): each bundled from its entry as wrangler bundles it, never imported, and run in the hub's own Miniflare beside the
// hub's Worker (`startLocalHub`'s `siblings`), with the compatibility and the assets' routing of the committed wrangler
// configurations. The site's assets are an owned fixture (test/fixtures/site/) unless a caller names a build: the unit
// job builds no page. Each is routed by its host, so `mf().dispatchFetch('https://site.test/…')` reaches the site's
// Worker under the site's own URL, as H1's scripted member already sends a browser's request, and any other host the
// hub's. Not `getWorker`: Miniflare carries that through a /cdn-cgi/ path whose guard refuses an Origin it does not
// route, another site's among them. Never a loopback hop either, which would turn the URL's origin into the hop's.
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import type { V4WorkerOptions } from 'miniflare';
import type { Siblings } from '../../../desk-hub/test/support/local';

const require = createRequire(import.meta.url);
const { unstable_getMiniflareWorkerOptions } = require('wrangler') as typeof import('wrangler');

const APP = resolve(import.meta.dirname, '../..');
export const SITE_HOST = 'site.test';
export const SITE_ORIGIN = `https://${SITE_HOST}`;
export const FRAMES_HOST = 'frames.test';
export const FRAMES_ORIGIN = `https://${FRAMES_HOST}`;
/** A third site, for what frames the site or calls it from elsewhere. */
export const OTHER_ORIGIN = 'https://other.test';
export const SITE_WORKER = 'fleet-web';
export const FRAMES_WORKER = 'fleet-frames';
export const FIXTURE_ASSETS = resolve(APP, 'test/fixtures/site');

export type FleetScripts = { site: string; frames: string };

/** Bundles the two Workers into `dir`, as wrangler does (ES modules, the workerd conditions), and answers their paths. */
export async function bundleFleet(dir: string): Promise<FleetScripts> {
  const one = async (entry: string, name: string) => {
    const outfile = join(dir, `${name}.js`);
    await build({
      entryPoints: [resolve(APP, 'worker', entry)],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'neutral',
      target: 'es2024',
      conditions: ['workerd', 'worker', 'browser'],
      external: ['cloudflare:*'],
      logLevel: 'error',
    });
    return outfile;
  };
  return { site: await one('site.main.ts', 'site'), frames: await one('frames.main.ts', 'frames') };
}

type Picked = Pick<V4WorkerOptions, 'compatibilityDate' | 'compatibilityFlags' | 'assets'>;
function committed(config: string, assets?: string): Picked {
  const overrides = assets ? { assets: { directory: assets } } : undefined;
  return unstable_getMiniflareWorkerOptions(resolve(APP, config), undefined, { overrides }).workerOptions as Picked;
}

/**
 * The site and the frame host as `startLocalHub`'s siblings: the site bound to the hub's worker (`HUB`, or `hub` when a
 * suite binds another), with the stand-in's Access values, the hub's outside origin as `HUB_ORIGIN`, and the outbound
 * service that reaches the stand-in's certificates; the frame host made for the site's origin.
 */
export function fleetSiblings(scripts: FleetScripts, options: { assets?: string; hub?: string } = {}): Siblings {
  const site = committed('wrangler.site.jsonc', options.assets ?? FIXTURE_ASSETS);
  const frames = committed('wrangler.frames.jsonc');
  return ({ hub, origin, access, outbound }): V4WorkerOptions[] => [
    {
      name: SITE_WORKER,
      routes: [`${SITE_HOST}/*`],
      compatibilityDate: site.compatibilityDate,
      compatibilityFlags: site.compatibilityFlags,
      assets: site.assets,
      modules: true,
      scriptPath: scripts.site,
      modulesRoot: resolve(scripts.site, '..'),
      serviceBindings: { HUB: options.hub ?? hub },
      bindings: {
        HUB_ORIGIN: origin,
        FRAME_ORIGIN: FRAMES_ORIGIN,
        ACCESS_ISSUER: access.issuer,
        ACCESS_AUD: access.audience,
        ACCESS_CERTS_URL: access.certsUrl,
      },
      outboundService: outbound,
    },
    {
      name: FRAMES_WORKER,
      routes: [`${FRAMES_HOST}/*`],
      compatibilityDate: frames.compatibilityDate,
      compatibilityFlags: frames.compatibilityFlags,
      modules: true,
      scriptPath: scripts.frames,
      modulesRoot: resolve(scripts.frames, '..'),
      bindings: { SITE_ORIGIN },
    },
  ];
}

// The browser specs' hub (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2): the hub's suites' Worker
// in Miniflare with Fleet Web's two Workers beside it, serving the built page (dist/), the store on for `site.test`.
// Loaded through Vite's runner (rig.ts), as desk-web's hub specs load their harness: desk-hub's test support imports
// TypeScript by its extension and reads `import.meta`, which Playwright's own transform cannot load.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bundleHub } from '../../desk-hub/test/support/bundle';
import { startLocalHub, type LocalHub } from '../../desk-hub/test/support/local';
import { bundleFleet, fleetSiblings, SITE_HOST } from '../test/support/site';

/** The org's admin, whom the hub's stand-in admits. */
export { ADMIN } from '../../desk-hub/test/support/local';
export type RigHub = { hub: LocalHub; close(): Promise<void> };

export async function startHub(): Promise<RigHub> {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-web-e2e-'));
  try {
    const script = await bundleHub(join(dir, 'hub.js'));
    const scripts = await bundleFleet(dir);
    const hub = await startLocalHub({ script, store: { sites: [SITE_HOST] }, siblings: fleetSiblings(scripts, { assets: resolve(import.meta.dirname, '../dist') }) });
    return {
      hub,
      async close() {
        await hub.close();
        rmSync(dir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

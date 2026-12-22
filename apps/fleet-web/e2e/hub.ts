// The browser specs' hub (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2): the hub's suites' Worker
// in Miniflare with Fleet Web's two Workers beside it, serving the built page (dist/), the store on for `site.test`; the
// site reaches the hub through a stub that answers one stored path itself (stored.ts).
// Loaded through Vite's runner (rig.ts), as desk-web's hub specs load their harness: desk-hub's test support imports
// TypeScript by its extension and reads `import.meta`, which Playwright's own transform cannot load.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bundleHub } from '../../desk-hub/test/support/bundle';
import { startLocalHub, type LocalHub } from '../../desk-hub/test/support/local';
import { bundleFleet, fleetSiblings, SITE_HOST } from '../test/support/site';
import { STORED, STORED_JS, STORED_TYPE } from './stored';

/** The org's admin, whom the hub's stand-in admits. */
export { ADMIN } from '../../desk-hub/test/support/local';
export type RigHub = { hub: LocalHub; close(): Promise<void> };

/**
 * A test endpoint for the rig's socket bridge, beside the site and the hub and reached only by the rig's `upgradeTo`:
 * it accepts a WebSocket, echoes what it is sent, and on `close <code>` closes with that code (`close` alone: with none).
 */
export const TEST_SOCKETS = 'https://sockets.test/';
const SOCKETS_WORKER = `export default {
  fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response(null, { status: 426 });
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    server.addEventListener('message', (event) => {
      const [verb, code] = String(event.data).split(' ');
      if (verb !== 'close') return server.send('echo ' + event.data);
      if (code === undefined) server.close();
      else server.close(Number(code), 'closed by the test');
    });
    return new Response(null, { status: 101, webSocket: client });
  },
};`;

/** Stands between the site's Worker and the hub: answers the one stored path (stored.ts) and hands the hub the rest. */
const STORED_STUB = 'stored-stub';
const STORED_STUB_WORKER = `export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname + url.search !== ${JSON.stringify(STORED)}) return env.HUB.fetch(request);
    return new Response(${JSON.stringify(STORED_JS)}, { headers: { 'content-type': ${JSON.stringify(STORED_TYPE)} } });
  },
};`;

export async function startHub(): Promise<RigHub> {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-web-e2e-'));
  try {
    const script = await bundleHub(join(dir, 'hub.js'));
    const scripts = await bundleFleet(dir);
    const fleet = fleetSiblings(scripts, { assets: resolve(import.meta.dirname, '../dist'), hub: STORED_STUB });
    const sockets = { name: 'test-sockets', routes: [`${new URL(TEST_SOCKETS).host}/*`], modules: true, script: SOCKETS_WORKER, compatibilityDate: '2026-10-01' };
    const stub = (hub: string) => ({ name: STORED_STUB, modules: true, script: STORED_STUB_WORKER, compatibilityDate: '2026-10-01', serviceBindings: { HUB: hub } });
    const hub = await startLocalHub({ script, store: { sites: [SITE_HOST] }, siblings: (at) => [...fleet(at), sockets, stub(at.hub)] });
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

import { defineConfig } from '@playwright/test';

// Fleet Web's browser specs (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2): the built page served
// by the site's Worker in front of the hub's, in one Miniflare, behind the rig's `https` listener, which plays Access's
// part (e2e/rig.ts), in Playwright's own Chromium, which the gate installs on Linux, the only place it runs this. The
// rig's fixture launches the browser itself (e2e/fixtures.ts), with the flags its runtime certificate and its port ask
// for. One worker, which owns the rig and its hub.
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  outputDir: 'test-results',
  use: { headless: true, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});

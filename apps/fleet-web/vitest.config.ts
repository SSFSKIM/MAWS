import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Fleet Web's suites under MAWS's own vitest (the root config lists this file among its projects): the page's unit
// suites beside its sources, the Workers' beside theirs, and test/, where the site's Worker runs in front of the hub's on
// workerd. The global setup bundles the hub and the two Workers once per run; the suites serve an owned fixture of
// assets (test/fixtures/site/), never a build. Under Node; a suite that needs a DOM says so with
// `// @vitest-environment happy-dom`. The page itself is proved in a browser (e2e/).
export default defineConfig({
  plugins: [react({ babel: { plugins: ['babel-plugin-react-compiler'] } })],
  resolve: { alias: { '@shared': resolve(import.meta.dirname, '../../src/shared'), '@artifacts': resolve(import.meta.dirname, '../../src/artifacts') } },
  test: {
    name: 'fleet-web',
    root: import.meta.dirname,
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'worker/**/*.test.ts', 'test/**/*.test.ts'],
    globalSetup: ['test/support/bundle.ts'],
    // The global fetch reaches loopback only, as in the hub's suites.
    setupFiles: ['../desk-hub/test/support/no-network.ts'],
    env: { LC_ALL: 'ko_KR.UTF-8', LANG: 'ko_KR.UTF-8' },
    // Each workerd suite starts a workerd process; under the Mac's load rule that start can take seconds.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Only the upgrade-and-back rehearsal (e2e/ux-upgrade.rig.ts), run on request. Neither the default suite nor an e2e group collects *.rig.ts.
export default defineConfig({
  ...base,
  testMatch: 'ux-upgrade.rig.ts',
  testIgnore: [],
  reporter: 'list',
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 15_000 },
});

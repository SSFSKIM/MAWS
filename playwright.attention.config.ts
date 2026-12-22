import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Only the on-demand picture journey. Neither the default suite nor an e2e group collects *.rig.ts.
export default defineConfig({
  ...base,
  testMatch: 'attention-shots.rig.ts',
  testIgnore: [],
  reporter: 'list',
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 15_000 },
});

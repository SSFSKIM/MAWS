import { defineConfig } from '@playwright/test';

// The page's live run (e2e/sheet-live.rig.ts; the plan's M5): a driver run by hand on a Mac, never by a gate. This
// config is its whole selection; the suite's own config (playwright.config.ts) collects *.spec.ts alone.
export default defineConfig({
  testDir: 'e2e',
  testMatch: 'sheet-live.rig.ts',
  workers: 1,
  retries: 0,
  timeout: 60 * 60_000,
  reporter: [['line']],
  outputDir: process.env.SHEET_LIVE_OUT ? `${process.env.SHEET_LIVE_OUT}/test-results` : 'test-results',
  use: { headless: true, trace: 'off' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium', ...(process.env.SHEET_E2E_CHANNEL && { channel: process.env.SHEET_E2E_CHANNEL }) } }],
});

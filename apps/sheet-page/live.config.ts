import { defineConfig } from '@playwright/test';
import { liveConfig, runnerOutput } from './e2e/live';

// The page's live run (e2e/sheet-live.rig.ts; the plan's M5): a driver run by hand on a Mac, never by a gate. This
// config is its whole selection; the suite's own config (playwright.config.ts) collects *.spec.ts alone.
//
// Where it writes is settled here, before the runner starts, at every read of this file (the runner's and the
// worker's): the run's variables are checked (SHEET_LIVE_OUT a new directory under a temporary directory, which the run
// creates), and Playwright's own output, which it clears before the test body, is a directory this read makes fresh
// under a temporary directory. No inherited path is trusted.
liveConfig();

export default defineConfig({
  testDir: 'e2e',
  testMatch: 'sheet-live.rig.ts',
  workers: 1,
  retries: 0,
  timeout: 60 * 60_000,
  reporter: [['line']],
  outputDir: runnerOutput(),
  use: { headless: true, trace: 'off' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium', ...(process.env.SHEET_E2E_CHANNEL && { channel: process.env.SHEET_E2E_CHANNEL }) } }],
});

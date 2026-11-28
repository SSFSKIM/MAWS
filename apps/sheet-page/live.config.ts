import { mkdtempSync } from 'node:fs';
import { defineConfig } from '@playwright/test';
import { liveConfig } from './e2e/live';

// The page's live run (e2e/sheet-live.rig.ts; the plan's M5): a driver run by hand on a Mac, never by a gate. This
// config is its whole selection; the suite's own config (playwright.config.ts) collects *.spec.ts alone.
//
// Where it writes is settled here, before the runner starts: the run's variables are checked (SHEET_LIVE_OUT a new
// directory outside the checkout, which the run creates), and Playwright's own output, which it clears before the test
// body, is a directory made fresh under /tmp for this run. The config is read again by the worker, which inherits the
// first read's choice through the environment.
if (process.env.SHEET_LIVE_RUNNER_OUT === undefined) {
  liveConfig();
  process.env.SHEET_LIVE_RUNNER_OUT = mkdtempSync('/tmp/qs4-runner.');
}

export default defineConfig({
  testDir: 'e2e',
  testMatch: 'sheet-live.rig.ts',
  workers: 1,
  retries: 0,
  timeout: 60 * 60_000,
  reporter: [['line']],
  outputDir: process.env.SHEET_LIVE_RUNNER_OUT,
  use: { headless: true, trace: 'off' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium', ...(process.env.SHEET_E2E_CHANNEL && { channel: process.env.SHEET_E2E_CHANNEL }) } }],
});

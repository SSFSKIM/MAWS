import { defineConfig } from '@playwright/test';

// The sealed frame in Google Chrome and in Safari (e2e/sealed-frame-browsers.rig.ts; docs/doperpowers/plans/2026-12-02-
// task-board-b7-files-html.md M3's "Chrome and Safari on macOS"): run by hand on a Mac with a GUI session, never by a
// gate (`pnpm --filter sheet-page check:sealed-frame-browsers`). This config is its whole selection; the suite's own
// config (playwright.config.ts) collects *.spec.ts alone. The rig launches each browser itself.
export default defineConfig({
  testDir: 'e2e',
  testMatch: 'sealed-frame-browsers.rig.ts',
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: [['list']],
  outputDir: 'test-results/sealed-frame-browsers',
  use: { trace: 'off' },
});

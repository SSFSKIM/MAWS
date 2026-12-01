import { defineConfig } from '@playwright/test';
import base from '../playwright.config';

// The question sheet's MAWS-run live check (e2e/sheet-maws-live.rig.ts; docs/doperpowers/plans/
// 2026-11-27-question-sheet-c5-maws-run.md, M6): its own invocation, `pnpm exec playwright test --config
// e2e/sheet-maws-live.config.ts`, as C3's e2e/sheet-live.config.ts is. The driver is not a *.spec.ts, so no e2e group
// collects it; this is the shared config with the driver as its whole selection, one worker, its scenes in order.
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'sheet-maws-live.rig.ts',
  testIgnore: [],
  retries: 0,
  workers: 1,
  fullyParallel: false,
});

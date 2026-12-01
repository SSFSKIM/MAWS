import { defineConfig } from '@playwright/test';
import { runKind } from '../../test/support/board-live';
import { boardConfig } from './e2e/board-live';
import { runnerOutput } from './e2e/live';

// The Task Board's live run (e2e/board-live.rig.ts; docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, M5):
// the live gate group board-live, run on a Mac under MAWS_LIVE=1 (`pnpm e2e:board-live`), or as its dry run under
// BOARD_LIVE_DRY=1, which spends nothing. This config is its whole selection; the suite's own config (playwright.config.ts)
// collects *.spec.ts alone, and the sheet's live run is live.config.ts's.
//
// The run's variables are checked here, at every read of this file (the runner's and the worker's), so a run named
// wrongly, or one with neither variable, stops before anything starts; Playwright's own output, which it clears before
// the test body, is a directory this read makes fresh under a temporary directory. The evidence goes where
// BOARD_LIVE_OUT says (board-live.rig.ts).
runKind(process.env);
boardConfig();

export default defineConfig({
  testDir: 'e2e',
  testMatch: 'board-live.rig.ts',
  workers: 1,
  retries: 0,
  timeout: 60 * 60_000,
  reporter: [['line']],
  outputDir: runnerOutput(),
  // the rig launches its own Chromium inside its scratch (board-live.ts, launchBrowser): no fixture's browser is started
  use: { trace: 'off' },
});

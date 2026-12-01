import { mkdtempSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';
import base from '../playwright.config';
import { APP_DRY } from '../test/support/board-app-live';
import { runKind } from '../test/support/board-live';
import { appConfig } from './support/board-app-live';

// The Task Board's MAWS-app live run (e2e/board-live.rig.ts; docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md,
// M5): the live gate group board-app-live, run on a Mac under MAWS_LIVE=1 (`pnpm e2e:board-app-live`), or as its dry run
// under BOARD_APP_DRY=1, which spends nothing. This config is its whole selection: the driver is no *.spec.ts, so no
// other group collects it.
//
// The run's variables are checked here, at every read of this file (the runner's and the worker's), so a run named
// wrongly, or one with neither variable or both, stops before anything starts. A listing (`playwright test --list`, how
// the gate's scripts learn which specs a group collects) runs nothing, so it is not refused. Playwright's own output,
// which it clears before the test body, is a directory this read makes fresh under /tmp; the evidence goes where
// BOARD_APP_OUT says.
const listing = process.argv.includes('--list');
if (!listing) {
  runKind(process.env, APP_DRY);
  appConfig();
}

export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'board-live.rig.ts',
  testIgnore: [],
  workers: 1,
  retries: 0,
  fullyParallel: false,
  timeout: 70 * 60_000,
  reporter: [['list']], // no HTML report in the checkout: the evidence is BOARD_APP_OUT's
  outputDir: listing ? join(realpathSync('/tmp'), 'b3l-runner.list') : mkdtempSync(join(realpathSync('/tmp'), 'b3l-runner.')), // a listing writes nothing there
  use: { trace: 'off' },
});

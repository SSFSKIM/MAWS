// Opt-in two-checkout probe. Never turn a missing fixture into a passing single-tree CI job.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.', testMatch: ['rw.busy.ts','rw.cuts.ts','rw.day.ts','rw.recomposed.ts','rw.peer.ts','rw.peer-local.ts','rw.proof.ts','rw.pair.ts','rw.fate.ts','rw.results.ts','rw.media.ts','rw.read.ts','rw.controls.ts','rw.reads.ts','rw.composer.ts','rw.worktrees.ts','rw.side.ts'], workers: 1, retries: 0, timeout: 240_000, reporter: 'line',
  use: { trace:'off', video:'off', screenshot:'off' },
});

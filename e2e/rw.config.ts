// Opt-in two-checkout probe. Never turn a missing fixture into a passing single-tree CI job.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.', testMatch: ['rw.journey.ts','rw.peer.ts','rw.rpc.ts','rw.slot.ts','rw.proof.ts','rw.pair.ts'], workers: 1, retries: 0, timeout: 240_000, reporter: 'line',
  use: { trace:'off', video:'off', screenshot:'off' },
});

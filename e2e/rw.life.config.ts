import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.', testMatch: 'rw.life.ts', workers: 1, retries: 0, timeout: 600_000, reporter: 'line',
  use: { trace: 'off', video: 'off', screenshot: 'off' },
});

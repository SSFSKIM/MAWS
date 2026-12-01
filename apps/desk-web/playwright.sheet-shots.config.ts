import { defineConfig } from '@playwright/test';
import hub from './playwright.hub.config';

// The question sheet's screens rig (e2e-hub/cards-sheet.shots.ts; docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// M6): its own invocation, which nothing in the gate names. The rig is not a *.spec.ts, so the hub config's default
// testMatch never collects it; this is that config with the rig as its whole selection, in Playwright's WebKit (the
// phone's engine) and Chromium, each at a phone's viewport with touch and no hover, light theme. No retry: a scene that
// cannot reach its state is recorded as not reached and the run goes on. Built app first (`pnpm --filter desk-web build`).
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, colorScheme: 'light' } as const;

export default defineConfig({
  ...hub,
  testMatch: 'cards-sheet.shots.ts',
  retries: 0,
  reporter: [['list']],
  outputDir: 'test-results/sheet-shots',
  expect: { timeout: 10_000 },
  use: { headless: true, trace: 'off', actionTimeout: 15_000 },
  projects: [
    { name: 'webkit', use: { browserName: 'webkit', ...phone } },
    { name: 'chromium', use: { browserName: 'chromium', channel: process.env.DESK_E2E_CHANNEL ?? (process.platform === 'darwin' ? 'chrome' : undefined), ...phone } },
  ],
});

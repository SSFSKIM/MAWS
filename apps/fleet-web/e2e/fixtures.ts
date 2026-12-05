// The specs' `test`: one rig a worker (e2e/rig.ts), and the browser launched with its flags, which Playwright's own
// launch cannot know before the rig has made its certificate and its port. DESK_E2E_CHANNEL names another Chromium, as
// desk-web's specs take it.
import { test as base } from '@playwright/test';
import { startRig, type Rig } from './rig';

export const test = base.extend<object, { rig: Rig }>({
  rig: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires the fixtures argument to be destructured
    async ({}, use) => {
      const rig = await startRig();
      await use(rig);
      await rig.close();
    },
    { scope: 'worker', timeout: 120_000 },
  ],
  browser: [
    async ({ playwright, rig }, use) => {
      const channel = process.env.DESK_E2E_CHANNEL;
      const browser = await playwright.chromium.launch({ headless: true, args: rig.args, ...(channel && { channel }) });
      await use(browser);
      await browser.close();
    },
    { scope: 'worker' },
  ],
});
export { expect } from '@playwright/test';

// The sealed frame in a real browser (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// M3's Proves, "In a browser, alone"; Y25, Y27): a daemon of the rig; the paired page mints a ticket (sealed-frame.ts
// stands in for the frame's document), which is opened as a tab of its own. The embedded seal, through the real frame
// component, is html-preview.spec.ts's card case.
import type { Browser } from '@playwright/test';
import { expect, test } from './fixtures';
import { frameDocument, httpsServer, mintAndFrame, PLACE, type RigServer } from './sealed-frame';

const PUBLIC = 'public.example'; // a public-looking name the browser is told is 127.0.0.1, served over https by the rig

test.describe('a sealed frame on the page', () => {
  let browser: Browser;
  let https: RigServer;

  test.beforeEach(async ({ playwright }) => {
    const channel = process.env.SHEET_E2E_CHANNEL;
    browser = await playwright.chromium.launch({ ...(channel && { channel }), args: [`--host-resolver-rules=MAP ${PUBLIC} 127.0.0.1`] });
    https = await httpsServer(PUBLIC);
  });
  test.afterEach(async () => {
    await browser.close();
    await https.close();
  });

  test('alone: the ticket opened as a tab of its own is still of an opaque origin, reading nothing of the page’s', async ({ mawsd }) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    await page.goto(`${mawsd.url}/`);
    await mawsd.pair(page);
    await page.evaluate(() => localStorage.setItem('maws.sheet.standing-for-the-credential', 'not for a frame'));
    const html = frameDocument({ n: 2, link: `https://${PUBLIC}:${https.port}/opened` });
    const url = await page.evaluate(mintAndFrame, { document: html, credential: null, place: PLACE });

    const tab = await context.newPage();
    const answer = await tab.goto(url);
    expect(answer?.status()).toBe(200);
    expect(answer?.headers()['content-security-policy']).toMatch(/^sandbox allow-scripts; /);
    expect(answer?.headers()['x-frame-options']).toBeUndefined();
    await expect.poll(() => tab.evaluate(() => (window as unknown as { __report?: { done?: boolean } }).__report?.done === true)).toBe(true);
    const read = await tab.evaluate(async (pageOrigin) => {
      const tried = (run: () => unknown) => {
        try {
          return `gave ${String(run())}`;
        } catch (error) {
          return `refused: ${(error as Error).name}`;
        }
      };
      let fetched: string;
      try {
        fetched = `answered ${(await fetch(`${pageOrigin}/api/tasks`)).status}`;
      } catch (error) {
        fetched = `failed: ${(error as Error).name}`;
      }
      return {
        isFramed: window.parent !== window || window.top !== window,
        origin: self.origin,
        localStorage: tried(() => localStorage.getItem('maws.sheet.standing-for-the-credential')),
        credential: tried(() => localStorage.getItem('maws.sheet.credential')),
        sessionStorage: tried(() => sessionStorage.length),
        cookie: tried(() => document.cookie),
        pageTasks: fetched,
      };
    }, mawsd.url);
    expect(read).toEqual({ isFramed: false, origin: 'null', localStorage: 'refused: SecurityError', credential: 'refused: SecurityError', sessionStorage: 'refused: SecurityError', cookie: 'refused: SecurityError', pageTasks: 'failed: TypeError' });
    await context.close();
  });
});

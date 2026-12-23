// What the phone's first load fetches over an emulated mobile connection: Lighthouse's mobile network profile through
// Chromium's DevTools protocol — 150 ms round trip, 1.6 Mbps down, 750 kbps up — with the cache off, against the double
// serving the build gzip-compressed (the Worker's static assets are compressed too, with brotli where the browser takes
// it, so these bytes are an upper bound). The grid fetches nothing of the project view's Markdown stack, nor of MAWS's
// transcript or the question sheet, and stays under a byte budget. How long it takes is not asserted: timings move with
// the runner.
import type { Page } from '@playwright/test';
import { expect, seedKey, test } from './fixtures';
import { stageProject } from './scene';

const MOBILE = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 };
/** The grid's first load: the entry, React, the styles, and the page itself, gzip-compressed (about 110 kB in M4). */
const FIRST_LOAD_BUDGET = 160 * 1024;
const MARKDOWN_STACK = /\/assets\/(ProjectView|markdown|katex|shiki|lang-)/;
/** The chunks of the session view and the depth column, which carry MAWS's transcript (`Transcript`, its rows, its store). */
const TRANSCRIPT_CHUNKS = /\/assets\/(SessionView|TranscriptPane|DepthColumn|ReviewView)-/;

type Load = { bytes: number; urls: string[] };

/** Counts what the page fetches over the throttled connection, from the moment it is called. */
async function throttle(page: Page): Promise<() => Load> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', MOBILE);
  const urls = new Map<string, string>();
  const sizes = new Map<string, number>();
  cdp.on('Network.requestWillBeSent', (e: { requestId: string; request: { url: string } }) => urls.set(e.requestId, e.request.url));
  cdp.on('Network.loadingFinished', (e: { requestId: string; encodedDataLength: number }) => sizes.set(e.requestId, e.encodedDataLength));
  return () => {
    const done = [...sizes].filter(([id]) => urls.has(id) && !urls.get(id)!.startsWith('data:'));
    return { bytes: done.reduce((n, [, size]) => n + size, 0), urls: done.map(([id]) => new URL(urls.get(id)!).pathname) };
  };
}

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

test("the phone's first load draws the grid under its byte budget, and fetches none of the project view's Markdown, the transcript or the question sheet", async ({ page, hub }) => {
  test.setTimeout(60_000);
  await stageProject(hub);
  await seedKey(page, hub);
  const load = await throttle(page);
  await page.goto(hub.url);
  await expect(page.locator('[data-testid="grid"] li').first()).toBeVisible({ timeout: 30_000 });
  const drawn = load();
  expect(drawn.urls.filter((u) => MARKDOWN_STACK.test(u))).toEqual([]);
  expect(drawn.urls.filter((u) => TRANSCRIPT_CHUNKS.test(u))).toEqual([]);
  expect(drawn.bytes).toBeLessThan(FIRST_LOAD_BUDGET);

  await page.waitForTimeout(1000); // nothing fetched late
  const scripts = load().urls.filter((u) => u.endsWith('.js'));
  expect(scripts).not.toEqual([]);
  for (const url of scripts) {
    // The question sheet's C6.3 (M5): the app's sheet components, found by the string only their question card draws
    expect(await (await page.request.get(`${hub.url}${url}`)).text(), url).not.toContain('data-sheet-question');
  }
});

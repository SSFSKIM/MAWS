// An option's HTML preview on the page (the question sheet's C9, its MAWS plan's M2's Proves; L2, L3, L5 to L8; Q1), in a
// browser against a real daemon of the rig over a record the test seeds. The preview runs in B7's sealed frame part at a
// ticket the page mints (`POST /api/frames`) from the frame host, `sealed-frame.localhost`. What a frame could reach is
// judged where its requests would arrive: the rig's https server under a public name (the control, which must be
// reached), its plain http server, and the browser's own record of every request the frame made, the page server's host
// among them. What a frame opened is the browser's tabs. A press is the mouse's, at a point read before it.
import type { Locator, Page, Request, Response } from '@playwright/test';
import { linkPoint, REPORT } from '../../../test/support/task-board-html';
import { AGAIN_PATH, MARKDOWN_BLOCK, MOCKUPS, longQuestion, reportingPreview, reportingQuestion, settingsQuestion } from '../../../test/support/sheet-html';
import { expect, test } from './fixtures';
import { questionRecord, type Question } from './records';
import { httpServer, httpsServer } from './sealed-frame';
import type { Mawsd } from './rig';

const S = '5eed0000-0000-4000-8000-0000000000c9';
const card = (page: Page, id: string) => page.locator(`[data-sheet-question="${id}"]`);
const previewOf = (page: Page, id: string) => card(page, id).locator('[data-sheet-preview]');
const frameOf = (page: Page, id: string) => previewOf(page, id).locator('iframe');
const heightOf = (frame: Locator) => frame.evaluate((element) => Math.round(element.getBoundingClientRect().height));
const contentHeight = (frame: Locator) => frame.contentFrame().locator('html').evaluate(() => Math.ceil(document.documentElement.getBoundingClientRect().height));
const TICKET = (port: number) => new RegExp(`^http://sealed-frame\\.localhost:${port}/[A-Za-z0-9_-]{43}$`);

function seed(mawsd: Mawsd, questions: Record<string, unknown>[]): void {
  questionRecord(mawsd.home, S, questions as unknown as Question[]);
}
async function open(page: Page, mawsd: Mawsd): Promise<void> {
  await page.goto(`${mawsd.url}/s/${S}`);
  await mawsd.pair(page);
  await expect(card(page, 'q1')).toBeVisible({ timeout: 20_000 });
}
const mints = (page: Page) => {
  const minted: string[] = [];
  page.on('request', (request) => void (new URL(request.url()).pathname === '/api/frames' && request.method() === 'POST' && minted.push(request.url())));
  return minted;
};
// the page's colors as its tokens resolve
const tokens = (page: Page) =>
  page.evaluate(() => {
    const probe = document.createElement('span');
    document.body.append(probe);
    probe.style.color = 'var(--fg)';
    const fg = getComputedStyle(probe).color;
    probe.remove();
    return { fg, font: getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim() };
  });

test('each of two mockups runs in a frame under the options, in the page’s colors with its own style over the part’s, as tall as its content and its script run; picking the other makes its frame anew; nothing of the page’s origin carries a preview as a document (L2, L7, L8, Q1, E10)', async ({ page, mawsd }) => {
  test.setTimeout(90_000);
  seed(mawsd, [settingsQuestion(1)]);
  const minted = mints(page);
  const responses: Response[] = [];
  page.on('response', (response) => void (new URL(response.url()).origin === mawsd.url && responses.push(response)));
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, mawsd);

  // the recommended option's mockup, in a frame at a ticket of the frame host, sandboxed, under the options
  const frame = frameOf(page, 'q1');
  await expect(frame).toHaveCount(1, { timeout: 15_000 });
  await expect(previewOf(page, 'q1')).toHaveAttribute('data-sheet-preview', 'Sidebar');
  await expect(frame).toHaveAttribute('src', TICKET(mawsd.port));
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  expect(await frame.evaluate((element) => element.hasAttribute('srcdoc'))).toBe(false);
  const options = card(page, 'q1').getByRole('radiogroup');
  const [optionsBox, previewBox] = [(await options.boundingBox())!, (await previewOf(page, 'q1').boundingBox())!];
  expect(previewBox.y, 'the preview under the options').toBeGreaterThanOrEqual(optionsBox.y + optionsBox.height);
  expect(Math.abs(previewBox.x - optionsBox.x), 'at the card’s full width').toBeLessThan(2);
  test.info().annotations.push({ type: 'the card’s preview, under its options', description: JSON.stringify({ optionsBox, previewBox }) });

  // its script ran, and the frame is as tall as its content
  await expect(frame.contentFrame().locator('#title')).not.toBeEmpty({ timeout: 15_000 });
  expect(await frame.contentFrame().locator('#rows > *').count()).toBeGreaterThan(0);
  await expect.poll(async () => (await heightOf(frame)) === (await contentHeight(frame)), { timeout: 5_000 }).toBe(true);
  expect(await heightOf(frame)).toBeGreaterThan(200);
  // Q1: the part's head and the mockup's own document fold into one, the mockup's style applied after the part's: its
  // own font, and the page's colors through the variables it reads
  const page_ = await tokens(page);
  const inside = await frame.contentFrame().locator('body').evaluate((body) => ({ font: getComputedStyle(body).fontFamily, color: getComputedStyle(body).color, fg: getComputedStyle(document.documentElement).getPropertyValue('--fg').trim(), doctype: document.doctype?.name ?? null, title: document.title }));
  expect(inside.font).toContain('Segoe UI');
  expect(inside.font.replaceAll(' ', '')).not.toBe(page_.font.replaceAll(' ', ''));
  expect(inside.color).toBe(page_.fg);
  expect(inside.fg).not.toBe('');
  expect(inside).toMatchObject({ doctype: 'html', title: 'Settings, direction A: sidebar' });

  // pointing at the other option changes nothing; picking it makes its frame anew, under a new ticket
  const first = await frame.getAttribute('src');
  await card(page, 'q1').getByRole('radio', { name: /^Tabs/ }).hover();
  await card(page, 'q1').getByRole('radio', { name: /^Keep/ }).hover();
  await page.waitForTimeout(500);
  await expect(frame).toHaveAttribute('src', first!);
  expect(minted).toHaveLength(1);
  await card(page, 'q1').getByRole('radio', { name: /^Tabs/ }).click();
  await expect(previewOf(page, 'q1')).toHaveAttribute('data-sheet-preview', 'Tabs');
  await expect(frame).not.toHaveAttribute('src', first!, { timeout: 10_000 });
  await expect(frame.contentFrame().locator('[role="tab"]').first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await heightOf(frame)) === (await contentHeight(frame)), { timeout: 5_000 }).toBe(true);
  expect(minted).toHaveLength(2);

  // L7: the Markdown preview and the context hold their blocks as text
  await card(page, 'q1').getByRole('radio', { name: /^Keep/ }).click();
  await expect(previewOf(page, 'q1')).toContainText(MARKDOWN_BLOCK);
  await expect(card(page, 'q1')).toContainText('<div id="context-block">');
  expect(await page.locator('#markdown-block, #context-block, #title, #rows').count()).toBe(0);
  expect(await page.evaluate(() => (window as { __contextRan?: number }).__contextRan)).toBeUndefined();
  await expect(frameOf(page, 'q1')).toHaveCount(0);

  // L8: every response of the page's origin while the card was drawn and each preview shown: none of an HTML or SVG type
  // but the shell, which holds none of a preview, and none holding a preview's text but the read's JSON
  const markers = [MOCKUPS.sidebar, MOCKUPS.tabs].map((html) => /<title>([^<]+)<\/title>/.exec(html)![1]!);
  const seen: { path: string; type: string; holds: boolean }[] = [];
  for (const response of responses) {
    const type = (response.headers()['content-type'] ?? '').split(';')[0]!.trim();
    const body = await response.body().then((bytes) => bytes.toString('utf8'), () => '');
    seen.push({ path: new URL(response.url()).pathname, type, holds: markers.some((marker) => body.includes(marker)) });
  }
  test.info().annotations.push({ type: 'the page origin’s responses', description: JSON.stringify(seen) });
  const documents = seen.filter((entry) => /html|svg/.test(entry.type));
  expect(documents.length).toBeGreaterThan(0);
  expect(documents.filter((entry) => entry.path !== `/s/${S}` || entry.holds)).toEqual([]);
  expect(seen.filter((entry) => entry.holds).every((entry) => entry.path === `/api/sheets/${S}` && entry.type === 'application/json')).toBe(true);
  expect(seen.some((entry) => entry.holds), 'the read carried the previews').toBe(true);
});

test('the seal from a card: the frame reaches the public web over https and nothing of the page; one press on a web link opens one tab with no opener, and the other links, an unasked post and a second post after the press open nothing (L3, L5)', async ({ mawsd, playwright }) => {
  test.setTimeout(90_000);
  const PUBLIC = 'public.example';
  const browser = await playwright.chromium.launch({ ...(process.env.SHEET_E2E_CHANNEL && { channel: process.env.SHEET_E2E_CHANNEL }), args: [`--host-resolver-rules=MAP ${PUBLIC} 127.0.0.1`] });
  const https = await httpsServer(PUBLIC);
  const http = await httpServer();
  try {
    const httpsOrigin = `https://${PUBLIC}:${https.port}`;
    const links = ['mailto:someone@example.com', `http://localhost:${http.port}/local-link`, 'https://box.tail1234.ts.net/x', `${httpsOrigin}/opened`];
    seed(mawsd, [reportingQuestion(reportingPreview({ links, tries: { page: mawsd.url, https: httpsOrigin, http: `http://${PUBLIC}:${http.port}` }, unasked: `${httpsOrigin}/unasked`, again: httpsOrigin }))]);
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    const reports: Record<string, unknown>[] = [];
    page.on('console', (message) => void (message.text().startsWith(REPORT) && reports.push(JSON.parse(message.text().slice(REPORT.length)) as Record<string, unknown>)));
    // every answer a request of a frame of the frame host had, as the browser received it: a request that arrived anywhere
    // has one (the receiver for the page server's own host); one the frame's policy refused before sending has none
    const fromFrames: string[] = [];
    const refused: string[] = [];
    const ofFrame = (request: Request) => {
      try {
        return request.frame().url().startsWith('http://sealed-frame.localhost') && !request.url().startsWith('http://sealed-frame.localhost');
      } catch {
        return false;
      }
    };
    page.on('response', (response) => void (ofFrame(response.request()) && fromFrames.push(response.url())));
    page.on('requestfailed', (request) => void (ofFrame(request) && refused.push(`${request.url()} ${request.failure()?.errorText ?? ''}`)));
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, mawsd);
    const pageUrl = page.url();
    const frame = frameOf(page, 'q1');
    await expect(frame).toHaveCount(1, { timeout: 15_000 });
    await expect.poll(() => reports.length, { timeout: 20_000 }).toBe(1);
    const report = reports[0] as Record<string, string | string[]>;
    test.info().annotations.push({ type: 'what a preview reached from the page’s card', description: JSON.stringify({ report, fromFrames, refused }) });
    // the surface's document, storage (the credential's) and cookies answer nothing; no window; the page's own host, by
    // plain http, refused before it was sent; the public web over https reached
    expect(report.origin).toBe('null');
    for (const name of ['parentDocument', 'topLocationRead', 'localStorage', 'cookie']) expect(report[name], name).toMatch(/^refused: SecurityError/);
    expect(report.windowOpen).toBe('gave null');
    expect(report.pageTasks).toMatch(/^failed: /);
    expect(report.http).toMatch(/^failed: /);
    expect(report.https).toBe('answered 200 ok');
    expect(https.paths.filter((path) => path !== '/favicon.ico')).toEqual(['/ok']); // the control, reached
    expect(http.paths).toEqual([]); // nothing arrived at the plain http receiver
    expect(fromFrames.filter((url) => new URL(url).host === new URL(mawsd.url).host)).toEqual([]); // nor at the page server's host
    expect(fromFrames.filter((url) => !url.startsWith(httpsOrigin))).toEqual([]);
    expect(await page.locator('#block, #report, #link-0').count()).toBe(0);

    // the unasked post opened nothing
    await page.waitForTimeout(1_000);
    expect(context.pages()).toHaveLength(1);
    // presses on the mailto, the local and the tailnet link open nothing; the web link opens one tab, with no opener
    const box = (await frame.boundingBox())!;
    const press = (i: number) => page.mouse.click(box.x + linkPoint(i).x, box.y + linkPoint(i).y);
    for (const i of [0, 1, 2]) await press(i);
    await page.waitForTimeout(1_000);
    expect(context.pages()).toHaveLength(1);
    const opening = context.waitForEvent('page');
    await press(3);
    const tab = await opening;
    await tab.waitForLoadState();
    expect(tab.url()).toBe(`${httpsOrigin}/opened`);
    expect(await tab.evaluate(() => ({ opener: window.opener as unknown, referrer: document.referrer }))).toEqual({ opener: null, referrer: '' });
    // the second post, made 1.5 s after the press with no press of its own and before focus is seen to return, opens nothing
    await page.waitForTimeout(3_000);
    expect(context.pages()).toHaveLength(2);
    expect(https.paths).not.toContain(AGAIN_PATH);
    await tab.close();
    expect(https.paths).not.toContain('/unasked');
    expect(page.url()).toBe(pageUrl);
    await expect(frame).toHaveAttribute('src', TICKET(mawsd.port));
    await context.close();
  } finally {
    await browser.close();
    await https.close();
    await http.close();
  }
});

test('a card scrolled well away and back holds a frame newly minted, which reports its height; a document whose frame never reports is asked for twice and then drawn as its text under "Not run here." (L6)', async ({ page, mawsd }) => {
  test.setTimeout(120_000);
  seed(mawsd, [settingsQuestion(1), ...Array.from({ length: 8 }, (_, i) => longQuestion(i + 2))]);
  const minted = mints(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, mawsd);
  const frame = frameOf(page, 'q1');
  await expect(frame).toHaveCount(1, { timeout: 15_000 });
  await expect.poll(() => heightOf(frame), { timeout: 15_000 }).toBeGreaterThan(16);
  const first = await frame.getAttribute('src');
  await card(page, 'q9').scrollIntoViewIfNeeded();
  await expect(frame).toHaveCount(0, { timeout: 10_000 });
  await card(page, 'q1').scrollIntoViewIfNeeded();
  await expect(frame).toHaveCount(1, { timeout: 10_000 });
  await expect(frame).not.toHaveAttribute('src', first!);
  expect(minted).toHaveLength(2);
  await expect(frame.contentFrame().locator('#title')).not.toBeEmpty({ timeout: 15_000 });
  await expect.poll(async () => (await heightOf(frame)) === (await contentHeight(frame)), { timeout: 5_000 }).toBe(true);

  // the frame host answers nothing it serves from now on: the next mount's two tickets never report, then its text
  await page.route((url) => url.hostname === 'sealed-frame.localhost', (route) => route.fulfill({ status: 404, body: '' }));
  await card(page, 'q1').getByRole('radio', { name: /^Tabs/ }).click();
  const notRun = previewOf(page, 'q1').locator('[data-sheet-not-run]');
  await expect(notRun).toHaveCount(1, { timeout: 30_000 });
  await expect(notRun).toContainText('Not run here.');
  expect(await notRun.locator('code').textContent()).toBe(MOCKUPS.tabs);
  await expect(frameOf(page, 'q1')).toHaveCount(0);
  expect(minted).toHaveLength(4);
});

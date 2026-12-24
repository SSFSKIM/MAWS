// An option's HTML preview on the page (the question sheet's C9, its MAWS plan's M2's Proves; L2, L3, L5; Q1), in a
// browser against a real daemon of the rig over a record the test seeds. The preview runs in B7's sealed frame part at a
// ticket the page mints (`POST /api/frames`) from the frame host, `sealed-frame.localhost`. What a frame could reach is
// judged where its requests would arrive: the rig's https server under a public name (the control, which must be
// reached), its plain http server, and the page server's own ingress, which the rig records as the daemon takes each
// request in. What a frame opened is the browser's tabs. A press is the mouse's, at a point read before it.
import type { Locator, Page } from '@playwright/test';
import { linkPoint, REPORT } from '../../../test/support/task-board-html';
import { AGAIN_PATH, AGAIN_SENT, MOCKUP_RAN, MOCKUP_TITLES, reportingPreview, reportingQuestion, settingsQuestion } from '../../../test/support/sheet-html';
import { expect, test } from './fixtures';
import { questionRecord, type Question } from './records';
import { httpServer, httpsServer } from './sealed-frame';
import { startMawsd, type Mawsd } from './rig';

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

// L2 and Q1 for one mockup's frame: its own script drew what only it draws; the frame is as tall as its content; its
// own style is applied after the part's (its font, its title) and its text is in the page's `--fg`, which the part's
// variables hand it
async function runs(page: Page, frame: Locator, mockup: keyof typeof MOCKUP_RAN): Promise<void> {
  await expect(frame.contentFrame().locator(MOCKUP_RAN[mockup]).first()).toBeAttached({ timeout: 15_000 });
  await expect.poll(async () => (await heightOf(frame)) === (await contentHeight(frame)), { timeout: 5_000, message: `${mockup}: as tall as its content` }).toBe(true);
  expect(await heightOf(frame)).toBeGreaterThan(100);
  const surface = await tokens(page);
  const inside = await frame.contentFrame().locator('body').evaluate((body) => ({ font: getComputedStyle(body).fontFamily, color: getComputedStyle(body).color, doctype: document.doctype?.name ?? null, title: document.title }));
  expect(inside.font, `${mockup}: its own font`).toContain('Segoe UI');
  expect(inside.font.replaceAll(' ', '')).not.toBe(surface.font.replaceAll(' ', ''));
  expect(inside.color, `${mockup}: in the page’s --fg`).toBe(surface.fg);
  expect(inside.doctype).toBe('html');
  expect(MOCKUP_TITLES).toContain(inside.title);
}

test('a mockup runs in a frame under a ticket of the frame host, in the page’s colors with its own style over the part’s, as tall as its content and its script run; picking another makes its frame anew (L2, Q1, E10)', async ({ page, mawsd }) => {
  seed(mawsd, [settingsQuestion(1)]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, mawsd);
  const frame = frameOf(page, 'q1');
  await expect(frame).toHaveCount(1, { timeout: 15_000 });
  await expect(frame).toHaveAttribute('src', TICKET(mawsd.port));
  await runs(page, frame, 'sidebar'); // the recommended option's
  const first = await frame.getAttribute('src');
  await card(page, 'q1').getByRole('radio', { name: /^Tabs/ }).click();
  await expect(frame).not.toHaveAttribute('src', first!, { timeout: 10_000 });
  await runs(page, frame, 'tabs');
});

test('the seal from a card: the frame reaches the public web over https and nothing of the page; one press on a web link opens one tab with no opener, and the other links, an unasked post and a second post after the press open nothing (L3, L5)', async ({ playwright }) => {
  test.setTimeout(90_000);
  const mawsd = await startMawsd({ ingress: true });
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
    let again = 0;
    page.on('console', (message) => void (message.text() === AGAIN_SENT && (again += 1)));
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, mawsd);
    const pageUrl = page.url();
    const frame = frameOf(page, 'q1');
    await expect(frame).toHaveCount(1, { timeout: 15_000 });
    await expect.poll(() => reports.length, { timeout: 20_000 }).toBe(1);
    const report = reports[0] as Record<string, string | string[]>;
    const ingress = mawsd.ingress();
    test.info().annotations.push({ type: 'what a preview reached from the page’s card', description: JSON.stringify({ report, ingress, https: https.paths, http: http.paths }) });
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
    // the page server's ingress: the page's own requests and the frame's document arrived, and nothing of the frame's
    // own (a sandboxed frame's request says Origin `null`)
    const pageHost = new URL(mawsd.url).host;
    const frameHost = `sealed-frame.localhost:${mawsd.port}`;
    expect(ingress.some((entry) => entry.host === pageHost && entry.method === 'GET' && entry.path === `/api/sheets/${S}`), 'the page’s own read arrived').toBe(true);
    expect(ingress.some((entry) => entry.host === frameHost && entry.method === 'GET' && TICKET(mawsd.port).test(`http://${frameHost}${entry.path}`)), 'the frame’s document arrived').toBe(true);
    expect(ingress.filter((entry) => entry.origin === 'null'), 'nothing the frame asked arrived').toEqual([]);
    expect(ingress.filter((entry) => entry.host === frameHost && !TICKET(mawsd.port).test(`http://${frameHost}${entry.path}`))).toEqual([]);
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
    // the second post, made 1.5 s after the press with no press of its own and before focus is seen to return, was made
    // (its witness) and opened nothing
    await expect.poll(() => again, { timeout: 10_000 }).toBe(1);
    await page.waitForTimeout(1_000);
    expect(context.pages()).toHaveLength(2);
    expect(https.paths).not.toContain(AGAIN_PATH);
    await tab.close();
    expect(https.paths).not.toContain('/unasked');
    expect(page.url()).toBe(pageUrl);
    await expect(frame).toHaveAttribute('src', TICKET(mawsd.port));
    expect(mawsd.ingress().filter((entry) => entry.origin === 'null'), 'nothing the frame asked arrived, after the presses either').toEqual([]);
    await context.close();
  } finally {
    await browser.close();
    await https.close();
    await http.close();
    await mawsd.dispose();
  }
});

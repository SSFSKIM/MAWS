// An option's HTML preview on the page (the question sheet's C9, its MAWS plan's M2's Proves; L2, L3, L5 to L8; Q1), in a
// browser against a real daemon of the rig over a record the test seeds. The preview runs in B7's sealed frame part at a
// ticket the page mints (`POST /api/frames`) from the frame host, `sealed-frame.localhost`. What a frame could reach is
// judged where its requests would arrive: the rig's https server under a public name (the control, which must be
// reached), its plain http server, and the page server's own ingress, which the rig records as the daemon takes each
// request in. What a frame opened is the browser's tabs. A press is the mouse's, at a point read before it.
import type { Locator, Page, Response } from '@playwright/test';
import { linkPoint, REPORT } from '../../../test/support/task-board-html';
import { AGAIN_PATH, AGAIN_SENT, dashboardQuestion, MARKDOWN_BLOCK, markdownQuestion, MOCKUP_RAN, MOCKUP_TITLES, MOCKUPS, longQuestion, reportingPreview, reportingQuestion, settingsQuestion } from '../../../test/support/sheet-html';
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

// The card's two parts as the browser lays them out at a card width set in the page: under means the preview's top is
// at or below the options' bottom and it starts where they start
async function layoutAt(page: Page, id: string, width: number) {
  await card(page, id).evaluate((element, px) => Object.assign((element as HTMLElement).style, { width: `${px}px`, maxWidth: 'none', minWidth: `${px}px` }), width);
  await page.waitForTimeout(100);
  const options = (await card(page, id).getByRole('radiogroup').boundingBox())!;
  const preview = (await previewOf(page, id).boundingBox())!;
  const article = (await card(page, id).boundingBox())!;
  return { article: Math.round(article.width), under: preview.y >= options.y + options.height - 1 && Math.abs(preview.x - options.x) < 2, beside: preview.x >= options.x + options.width - 1 };
}

// Every response of the page's origin, its body read as it arrives; a status that carries no body is said so, and a body
// that cannot be read is `unread`
type Answered = { path: string; status: number; type: string; body: string | null | 'unread' };
function answersOf(page: Page, origin: string): () => Promise<Answered[]> {
  const read: Promise<Answered>[] = [];
  const bodyless = (status: number) => status < 200 || status === 204 || status === 304 || (status >= 300 && status < 400);
  const answered = async (response: Response): Promise<Answered> => {
    const status = response.status();
    const entry = { path: new URL(response.url()).pathname, status, type: (response.headers()['content-type'] ?? '').split(';')[0]!.trim() };
    if (bodyless(status)) return { ...entry, body: null };
    return { ...entry, body: await response.body().then((bytes) => bytes.toString('utf8'), () => 'unread' as const) };
  };
  page.on('response', (response) => void (new URL(response.url()).origin === origin && read.push(answered(response))));
  return () => Promise.all(read);
}

test('each of the three mockups runs in a frame under the options, in the page’s colors with its own style over the part’s, as tall as its content and its script run; one column at 400 and at 800 px; picking another makes its frame anew; nothing of the page’s origin carries a preview as a document (L2, L7, L8, Q1, E10)', async ({ page, mawsd }) => {
  test.setTimeout(120_000);
  seed(mawsd, [settingsQuestion(1), dashboardQuestion(2), markdownQuestion(3)]);
  const minted = mints(page);
  const answers = answersOf(page, mawsd.url);
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, mawsd);

  // the recommended options' mockups, each in a frame at a ticket of the frame host, sandboxed
  const frame = frameOf(page, 'q1');
  await expect(frame).toHaveCount(1, { timeout: 15_000 });
  await expect(previewOf(page, 'q1')).toHaveAttribute('data-sheet-preview', 'Sidebar');
  await expect(frame).toHaveAttribute('src', TICKET(mawsd.port));
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  expect(await frame.evaluate((element) => element.hasAttribute('srcdoc'))).toBe(false);
  await runs(page, frame, 'sidebar');
  await card(page, 'q2').scrollIntoViewIfNeeded();
  await expect(frameOf(page, 'q2')).toHaveCount(1, { timeout: 15_000 });
  await expect(previewOf(page, 'q2')).toHaveAttribute('data-sheet-preview', 'Chart first');
  await runs(page, frameOf(page, 'q2'), 'dashboard');

  // one column at a card of 400 px and of 800 px, as laid out; the Markdown-only question beside its options at 800 px
  await card(page, 'q1').scrollIntoViewIfNeeded();
  for (const width of [400, 800]) {
    const laid = await layoutAt(page, 'q1', width);
    test.info().annotations.push({ type: `q1 at ${width} px`, description: JSON.stringify(laid) });
    expect(laid.article).toBe(width);
    expect(laid.under, `the mockup under the options at ${width} px`).toBe(true);
  }
  const control = await layoutAt(page, 'q3', 800);
  expect(control, 'a Markdown preview beside its options at 800 px').toMatchObject({ article: 800, under: false, beside: true });
  await card(page, 'q1').evaluate((element) => void (element as HTMLElement).removeAttribute('style'));
  await card(page, 'q3').evaluate((element) => void (element as HTMLElement).removeAttribute('style'));

  // pointing at the other option changes nothing; picking it makes its frame anew, under a new ticket
  const first = await frame.getAttribute('src');
  const mintedBefore = minted.length;
  await card(page, 'q1').getByRole('radio', { name: /^Tabs/ }).hover();
  await card(page, 'q1').getByRole('radio', { name: /^Keep/ }).hover();
  await page.waitForTimeout(500);
  await expect(frame).toHaveAttribute('src', first!);
  expect(minted).toHaveLength(mintedBefore);
  await card(page, 'q1').getByRole('radio', { name: /^Tabs/ }).click();
  await expect(previewOf(page, 'q1')).toHaveAttribute('data-sheet-preview', 'Tabs');
  await expect(frame).not.toHaveAttribute('src', first!, { timeout: 10_000 });
  await runs(page, frame, 'tabs');
  expect(minted).toHaveLength(mintedBefore + 1);

  // L7: the Markdown preview and the context hold their blocks as text
  await card(page, 'q1').getByRole('radio', { name: /^Keep/ }).click();
  await expect(previewOf(page, 'q1')).toContainText(MARKDOWN_BLOCK);
  await expect(card(page, 'q1')).toContainText('<div id="context-block">');
  expect(await page.locator('#markdown-block, #context-block, #title, #rows, #tiles').count()).toBe(0);
  expect(await page.evaluate(() => (window as { __contextRan?: number }).__contextRan)).toBeUndefined();
  await expect(frameOf(page, 'q1')).toHaveCount(0);

  // L8: every response of the page's origin while the cards were drawn and each mockup shown, each body read as it came.
  // A status with no body is said so and is no document; every other body was read. Of HTML or SVG type there is the
  // shell alone, read, holding no mockup; the only bodies holding a mockup are the read's JSON, read
  const seen = await answers();
  test.info().annotations.push({ type: 'the page origin’s responses', description: JSON.stringify(seen.map(({ body, ...rest }) => ({ ...rest, body: body === null || body === 'unread' ? body : body.length }))) });
  const holds = (entry: Answered) => typeof entry.body === 'string' && entry.body !== 'unread' && MOCKUP_TITLES.some((title) => (entry.body as string).includes(title));
  expect(seen.filter((entry) => entry.body === 'unread'), 'every body read').toEqual([]);
  expect(seen.filter((entry) => entry.body === null && /html|svg/.test(entry.type)), 'no bodyless document').toEqual([]);
  const documents = seen.filter((entry) => /html|svg/.test(entry.type));
  expect(documents.map((entry) => [entry.path, entry.status])).toEqual([[`/s/${S}`, 200]]);
  expect(documents[0]!.body).toMatch(/^<!doctype html>/i);
  expect(holds(documents[0]!), 'the shell holds no mockup').toBe(false);
  const reads = seen.filter((entry) => entry.path === `/api/sheets/${S}` && entry.status === 200);
  expect(reads.length).toBeGreaterThan(0);
  for (const entry of reads) expect(entry.type).toBe('application/json');
  expect(reads.some(holds), 'the read carried the mockups').toBe(true);
  expect(seen.filter(holds).filter((entry) => !reads.includes(entry))).toEqual([]);
});

// The review of M2: focus in an unpicked option's frame holds that preview only while focus is there. Pressed into, the
// frame stays the same element and nothing is picked; scrolled far enough away that the part unmounts the focused frame,
// focus falls to the page's body, and back in view the recommended option's preview is shown again.
test('a press into the frame of a focused, unpicked option keeps that frame, picks nothing and moves no Send; scrolled away and back, the recommended option’s preview is shown (E10)', async ({ page, mawsd }) => {
  test.setTimeout(90_000);
  seed(mawsd, [settingsQuestion(1), ...Array.from({ length: 8 }, (_, i) => longQuestion(i + 2))]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, mawsd);
  const frame = frameOf(page, 'q1');
  await expect(previewOf(page, 'q1')).toHaveAttribute('data-sheet-preview', 'Sidebar');
  await expect(frame).toHaveCount(1, { timeout: 15_000 });
  await card(page, 'q1').getByRole('radio', { name: /^Tabs/ }).focus();
  await expect(previewOf(page, 'q1')).toHaveAttribute('data-sheet-preview', 'Tabs');
  await runs(page, frame, 'tabs');
  const src = await frame.getAttribute('src');
  await frame.evaluate((element) => void (element.dataset.marked = 'tabs'));
  const box = (await frame.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + Math.min(box.height - 10, 200)); // into the mockup's cards, no link
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME');
  await expect(previewOf(page, 'q1')).toHaveAttribute('data-sheet-preview', 'Tabs');
  await expect(frame).toHaveAttribute('data-marked', 'tabs'); // the same element
  await expect(frame).toHaveAttribute('src', src!);
  for (const radio of await card(page, 'q1').getByRole('radio').all()) await expect(radio).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('[data-sheet-foot]').getByRole('button', { name: /^Send/ })).toHaveText('Send');

  await card(page, 'q9').scrollIntoViewIfNeeded();
  await expect(frameOf(page, 'q1')).toHaveCount(0, { timeout: 10_000 });
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('IFRAME');
  await card(page, 'q1').scrollIntoViewIfNeeded();
  await expect(previewOf(page, 'q1')).toHaveAttribute('data-sheet-preview', 'Sidebar', { timeout: 10_000 });
  await expect(frameOf(page, 'q1')).toHaveCount(1, { timeout: 15_000 });
  await runs(page, frameOf(page, 'q1'), 'sidebar');
  await expect(page.locator('[data-sheet-foot]').getByRole('button', { name: /^Send/ })).toHaveText('Send');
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

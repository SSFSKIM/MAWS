// The sealed frame in a real browser (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// M3's Proves, "In a browser, embedded" and "In a browser, alone"; Y25, Y27; the owner's https-only ruling). A daemon of
// the rig; the paired page mints a ticket and frames it as B7's M6 will (sealed-frame.ts stands in for the frame's
// document and for the frame component's listener). What the frame could reach is its own report, posted to the
// parent; each refusal is also read from outside it: the page's and the frame's addresses, the tabs the browser holds,
// and the requests the rig's servers were sent.
//
// The order of the embedded case is the evidence's: a Playwright evaluation gives the page a user activation (CDP's
// `userGesture`), so after the one that frames both documents the spec only waits, reads the parent's console and
// presses with the mouse, and the first frame's unasked post comes 9 s after its load, past any activation of the
// spec's. The press outside is tried on the second frame, which has opened nothing: the parent's only reason to refuse
// its post is that the frame is not the active element.
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { frameDocument, httpServer, httpsServer, linkAt, listenForFrame, mintAndFrame, outsideAt, PLACE, RECORD, SECOND_PLACE, textAt, type FrameRecord, type Place, type RigServer } from './sealed-frame';

const PUBLIC = 'public.example'; // a public-looking name the browser is told is 127.0.0.1, served over https by the rig

// Each record the parent's listener writes to its console, and a wait for the first that passes `check`, made with no
// evaluation in the page
function recordsOf(page: Page): { all: FrameRecord[]; next(check: (record: FrameRecord) => boolean, ms?: number): Promise<FrameRecord> } {
  const all: FrameRecord[] = [];
  const waiters: (() => void)[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (!text.startsWith(RECORD)) return;
    all.push(JSON.parse(text.slice(RECORD.length)) as FrameRecord);
    for (const wake of waiters.splice(0)) wake();
  });
  return {
    all,
    async next(check, ms = 20_000) {
      const end = Date.now() + ms;
      for (;;) {
        const found = all.find(check);
        if (found) return found;
        if (Date.now() > end) throw new Error(`no such record in ${ms} ms; heard: ${JSON.stringify(all)}`);
        await new Promise<void>((wake) => {
          waiters.push(wake);
          setTimeout(wake, 200);
        });
      }
    },
  };
}

test.describe('a sealed frame on the page', () => {
  let browser: Browser;
  let https: RigServer;
  let http: RigServer;

  test.beforeEach(async ({ playwright }) => {
    const channel = process.env.SHEET_E2E_CHANNEL;
    browser = await playwright.chromium.launch({ ...(channel && { channel }), args: [`--host-resolver-rules=MAP ${PUBLIC} 127.0.0.1`] });
    https = await httpsServer(PUBLIC);
    http = await httpServer();
  });
  test.afterEach(async () => {
    await browser.close();
    await https.close();
    await http.close();
  });

  test('embedded: the frame reaches the web over https alone and nothing of the board; a press in it, and no other post, opens its link as an ordinary tab', async ({ mawsd }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    await page.addInitScript(listenForFrame, true);
    const records = recordsOf(page);
    await page.goto(`${mawsd.url}/`);
    await mawsd.pair(page);
    const pageUrl = page.url();
    const httpsOrigin = `https://${PUBLIC}:${https.port}`;
    const httpOrigin = `http://${PUBLIC}:${http.port}`;
    const link = `${httpsOrigin}/opened`;
    const html = frameDocument({ n: 1, link, tries: { page: mawsd.url, https: httpsOrigin, http: httpOrigin }, unasked: { after: 9_000, open: `${httpsOrigin}/unasked` } });
    const second = frameDocument({ n: 2, link: `${httpsOrigin}/second`, onBlur: httpsOrigin });
    // both framed by one evaluation, the spec's last before the presses
    const framing = (document: string, place: Place) => `(${mintAndFrame.toString()})(${JSON.stringify({ document, credential: null, place })})`;
    const [url, secondUrl] = (await page.evaluate(`(async () => [await ${framing(html, PLACE)}, await ${framing(second, SECOND_PLACE)}])()`)) as [string, string];
    for (const address of [url, secondUrl]) expect(address).toMatch(new RegExp(`^http://sealed-frame\\.localhost:${mawsd.port}/[A-Za-z0-9_-]{43}$`));

    // what the frame could reach, by its own report
    const { data } = await records.next((record) => record.frame === PLACE.id && record.data.report?.done === true);
    const report = data.report as Record<string, string | string[]>;
    expect(report.origin).toBe('null');
    for (const name of ['parentDocument', 'topLocationRead', 'localStorage', 'sessionStorage', 'cookie']) expect(report[name], name).toMatch(/^refused: SecurityError/);
    expect(report.windowOpen).toBe('gave null');
    expect(report.formSubmit).toBe('ran'); // a submission refused by the sandbox throws nothing: the rig's server is the witness, below
    expect(report.pageTasks).toMatch(/^failed: /); // the page's own routes: plain http, refused by the policy
    expect(report.frameHostTasks).toMatch(/^failed: /);
    expect(report.https).toBe('answered 200 ok'); // the web over https
    expect(report.http).toMatch(/^failed: /); // and never plain http
    expect(report.violations).toEqual(expect.arrayContaining([expect.stringMatching(/^connect-src http:\/\/public\.example/), expect.stringMatching(/^connect-src http:\/\/sheet\.localhost/)]));
    expect(http.paths).toEqual([]);
    // its size: a post that reports a height above zero (a post made at load can come before the frame has a size)
    await records.next((record) => record.frame === PLACE.id && (record.data.height ?? 0) > 0);

    // nothing moved: the page's address, the frame's, and no tab more; no popup, top navigation or form went out
    expect(page.url()).toBe(pageUrl);
    expect(page.frames().map((frame) => frame.url())).toEqual(expect.arrayContaining([url, secondUrl]));
    expect(context.pages()).toHaveLength(1);
    expect(https.paths.filter((path) => ['/form', '/popup', '/top'].includes(path))).toEqual([]);

    // a post the frame's script makes with no press finds no activation, and opens nothing
    const unasked = await records.next((record) => record.data.open === `${httpsOrigin}/unasked`);
    expect(unasked).toMatchObject({ frame: PLACE.id, isActive: false, opened: false });

    // a press on the frame's link: the post arrives while the press is live and the frame is the active element; the
    // listener opens it as a tab with no opener, of the address's own origin, whose storage works
    const opening = context.waitForEvent('page');
    await page.mouse.click(linkAt(PLACE).x, linkAt(PLACE).y);
    const pressed = await records.next((record) => record.data.open === link);
    expect(pressed).toMatchObject({ frame: PLACE.id, isActive: true, activeIsFrame: true, spent: false, opened: true });
    const tab = await opening;
    await tab.waitForLoadState();
    expect(tab.url()).toBe(link);
    expect(await tab.evaluate(() => ({ opener: window.opener as unknown, referrer: document.referrer, origin: self.origin, stored: (localStorage.setItem('k', 'v'), localStorage.getItem('k')) }))).toEqual({ opener: null, referrer: '', origin: httpsOrigin, stored: 'v' });
    expect(records.all.filter((record) => record.data.open === link)).toHaveLength(1); // posted once
    expect(page.url()).toBe(pageUrl); // the press moved no page
    expect(page.frames().map((frame) => frame.url())).toContain(url);
    await tab.close();

    // the second frame, which has opened nothing, takes focus from a press on its text (no link, so no post); then a
    // press on the parent outside it blurs its window, and its script posts at once. The post finds the outside press's
    // activation live and the frame unspent, so only "the frame is not the active element" keeps it from opening
    await page.mouse.click(textAt(SECOND_PLACE).x, textAt(SECOND_PLACE).y);
    await page.mouse.click(outsideAt(SECOND_PLACE).x, outsideAt(SECOND_PLACE).y);
    const outside = await records.next((record) => record.frame === SECOND_PLACE.id && (record.data.open ?? '').startsWith(`${httpsOrigin}/blur-`));
    expect(outside).toMatchObject({ isActive: true, activeIsFrame: false, spent: false, opened: false });
    await new Promise((done) => setTimeout(done, 1_000));
    expect(records.all.filter((record) => record.frame === SECOND_PLACE.id && record.data.open !== undefined).every((record) => !record.opened)).toBe(true);
    expect(context.pages()).toHaveLength(1);

    // the rig's https server was asked for the frame's fetch and the opened tab, and for nothing a refusal kept back
    expect(https.paths.filter((path) => path !== '/favicon.ico').sort()).toEqual(['/ok', '/opened']); // the tab's own icon apart: no /form, /popup, /top, /unasked, /blur-*
    expect(http.paths).toEqual([]);
    await context.close();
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

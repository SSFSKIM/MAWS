// A block of HTML runs on the frame host (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2; acceptance
// 8): the frame's two messages driven by hand from a page of the site, as the page's own half (src/frames/tickets.ts,
// its suite) will drive them; the card's own frame is M7's. What the document can reach of the site's, that the frame's
// loading and its hand-off send the frame host nothing of it, and who can hand a frame a document. What a running
// document's own script fetches is B7's policy's to allow (it lets it reach `https:`), and no claim of this spec.
import type { Frame, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { FRAMES, OTHER, SITE } from './rig';

const MARK = 'block-7f3c';
/** The block: it reports what it can reach to its parent, and marks its own document. */
const BLOCK = `<!doctype html><title>${MARK}</title><p id="block">${MARK}</p><script>
const report = { ran: true, origin: self.origin };
try { report.storage = String(localStorage.length); } catch (error) { report.storage = error.name; }
try { report.cookie = String(document.cookie); } catch (error) { report.cookie = error.name; }
fetch('${SITE}/api/store/machines', { credentials: 'include' }).then((answer) => 'answered ' + answer.status, (error) => error.name).then((fetched) => {
  report.fetch = fetched;
  parent.postMessage({ block: report }, '*');
});
</script>`;

/** On a page of the site: a frame at the frame host under `ticket`, and what it posted to the page. */
async function framed(page: Page, ticket: string): Promise<{ ready: Array<{ origin: string; data: unknown }>; frame: Frame }> {
  await page.evaluate(
    ({ frames, ticket }) => {
      const seen: Array<{ origin: string; data: unknown }> = [];
      (window as unknown as { __seen: typeof seen }).__seen = seen;
      const iframe = document.createElement('iframe');
      iframe.src = `${frames}/#${ticket}`;
      window.addEventListener('message', (event) => {
        if (event.source === iframe.contentWindow) seen.push({ origin: event.origin, data: event.data });
      });
      document.body.append(iframe);
    },
    { frames: FRAMES, ticket },
  );
  await expect.poll(() => page.evaluate(() => (window as unknown as { __seen: unknown[] }).__seen.length)).toBeGreaterThan(0);
  const frame = page.frames().find((candidate) => candidate.url() === `${FRAMES}/#${ticket}`);
  if (!frame) throw new Error('no frame at the frame host');
  return { ready: await page.evaluate(() => (window as unknown as { __seen: Array<{ origin: string; data: unknown }> }).__seen), frame };
}
/** The page's answer to its first frame, as the page's half posts it. */
const hand = (page: Page, ticket: string, html: string) =>
  page.evaluate(({ ticket, html }) => window.frames[0].postMessage({ fleetFrame: 1, ticket, document: html }, '*'), { ticket, html });
const written = (frame: Frame) => frame.evaluate((mark) => document.getElementById('block')?.textContent === mark, MARK);
const settle = () => new Promise((resolve) => setTimeout(resolve, 500));

test('a document the page hands its frame runs there, at an opaque origin, reaching nothing of the site’s; loading the frame and handing it the document send the frame host nothing of it', async ({ page, rig }) => {
  const from = rig.requests.length;
  await page.goto(`${SITE}/`);
  const { ready, frame } = await framed(page, 't-runs');
  expect(ready).toEqual([{ origin: 'null', data: { fleetFrame: 1, ready: 't-runs' } }]);
  await hand(page, 't-runs', BLOCK);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __seen: Array<{ data: { block?: unknown } }> }).__seen.find((m) => m.data.block)?.data.block)).toEqual({
    ran: true,
    origin: 'null',
    storage: 'SecurityError',
    cookie: 'SecurityError',
    fetch: 'TypeError',
  });
  expect(await written(frame)).toBe(true);
  // The frame took one document: a second is not written over the first.
  await hand(page, 't-runs', '<p id="again">again</p>');
  await settle();
  expect(await frame.evaluate(() => document.getElementById('again'))).toBeNull();
  // The block fetches nothing there itself, so every request the frame host saw is the frame's loading.
  const toFrames = rig.requests.slice(from).filter((request) => request.host === 'frames.test');
  expect(toFrames.length).toBeGreaterThan(0);
  for (const request of toFrames) {
    expect(request.method).toBe('GET');
    expect(JSON.stringify(request)).not.toContain(MARK);
    expect(request.body.length).toBe(0);
  }
  // The block's fetch of the site's store left as another site's, which the hub refuses.
  const asked = rig.requests.slice(from).find((request) => request.host === 'site.test' && request.path === '/api/store/machines');
  expect(asked?.headers).toMatchObject({ origin: 'null', 'sec-fetch-site': 'cross-site' });
});

test('the frame’s address opened as a tab of its own posts nothing and takes no document', async ({ context }) => {
  const tab = await context.newPage();
  await tab.addInitScript(() => {
    const posted: unknown[] = [];
    (window as unknown as { __posted: unknown[] }).__posted = posted;
    const post = window.postMessage.bind(window);
    window.postMessage = ((message: unknown, options?: unknown) => {
      posted.push(message);
      post(message, options as string);
    }) as typeof window.postMessage;
  });
  await tab.goto(`${FRAMES}/#t-alone`);
  await settle();
  expect(await tab.evaluate(() => (window as unknown as { __posted: unknown[] }).__posted)).toEqual([]);
  await tab.evaluate((html) => window.postMessage({ fleetFrame: 1, ticket: 't-alone', document: html }, '*'), BLOCK);
  await settle();
  expect(await written(tab.mainFrame())).toBe(false);
  await tab.close();
});

test('a document from a window that is not the frame’s parent is not written; then its parent’s is', async ({ page }) => {
  await page.goto(`${SITE}/`);
  const { frame } = await framed(page, 't-parent');
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.evaluate((site) => void window.open(`${site}/`), SITE)]);
  await popup.waitForLoadState();
  // A window of the site's own origin, which reaches the frame through its opener.
  await popup.evaluate((html) => (window.opener as Window).frames[0].postMessage({ fleetFrame: 1, ticket: 't-parent', document: html }, '*'), BLOCK);
  await settle();
  expect(await written(frame)).toBe(false);
  await popup.close();
  await hand(page, 't-parent', BLOCK);
  await expect.poll(() => written(frame)).toBe(true);
});

// A document from another origin than the site's is refused by the frame's script too (worker/frames.test.ts); in a
// browser it never comes to that, since the frame's policy lets the site alone frame it.
test('another site’s page cannot frame the frame host: nothing loads there, and it is told nothing', async ({ page }) => {
  await page.goto(`${OTHER}/`);
  await page.evaluate(
    (frames) =>
      new Promise<void>((loaded) => {
        const seen: unknown[] = [];
        (window as unknown as { __seen: unknown[] }).__seen = seen;
        window.addEventListener('message', (event) => seen.push(event.data));
        const iframe = document.createElement('iframe');
        iframe.src = `${frames}/#t-other`;
        iframe.onload = () => loaded();
        document.body.append(iframe);
      }),
    FRAMES,
  );
  await settle();
  const framed = page.frames().find((frame) => frame !== page.mainFrame());
  expect(framed?.url().startsWith(FRAMES)).not.toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __seen: unknown[] }).__seen)).toEqual([]);
});

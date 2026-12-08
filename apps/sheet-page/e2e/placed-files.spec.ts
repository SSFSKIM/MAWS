// A question's files on the page (the question sheet's C9, Track V; its MAWS plan's M6's Proves; L1, L9; E5, E7, E12), in
// a browser against a real daemon of the rig over a record the test seeds with the files' bytes in it
// (test/support/sheet-files.ts): a picture and a recording placed in the context and a second recording in the list. The
// page's host fetches each with the credential, a picture by the body route's `ref=` and a recording by its `video=`,
// and draws it from an object URL of its own making. The suite's Chromium plays the WebM (it has no H.264).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page, Request } from '@playwright/test';
import { onDisk, PLACED, placedFiles, placedQuestion, SHEET_MEDIA } from '../../../test/support/sheet-files';
import { expect, test } from './fixtures';
import { questionRecord, type Question } from './records';
import type { Mawsd } from './rig';

const S = '5eed0000-0000-4000-8000-0000000000c9';
const card = (page: Page) => page.locator('[data-sheet-question="q1"]');
const context = (page: Page) => card(page).locator('[data-sheet-markdown]');

// The record, its question and the files' bytes, written before the page asks for any of it; with `fresh`, its files
// where the record says they are, so no row reads as changed since asked (the owner's picture)
function seed(mawsd: Mawsd, fresh = false): void {
  const question = placedQuestion(1, 'run.webm');
  questionRecord(mawsd.home, S, [(fresh ? onDisk(question, join(mawsd.home, 'c9-look-work')) : question) as unknown as Question]);
  for (const [path, bytes] of Object.entries(placedFiles())) {
    const file = join(mawsd.home, 'sheet', S, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
}

// Every request of the body route, with whether it carried the credential
function bodyRequests(page: Page): { query: string; authorized: boolean }[] {
  const seen: { query: string; authorized: boolean }[] = [];
  page.on('request', (request: Request) => {
    const url = new URL(request.url());
    if (url.pathname === `/api/sheets/${S}/body`) seen.push({ query: url.search, authorized: (request.headers().authorization ?? '').startsWith('Bearer ') });
  });
  return seen;
}

// Every object URL the page made, with the type of the blob it was made of
async function objectUrls(page: Page): Promise<() => Promise<{ url: string; type: string }[]>> {
  await page.addInitScript(() => {
    const made: { url: string; type: string }[] = [];
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      const url = create(blob);
      made.push({ url, type: blob instanceof Blob ? blob.type : 'media-source' });
      return url;
    };
    (window as unknown as { objectUrls: unknown }).objectUrls = made;
  });
  return () => page.evaluate(() => (window as unknown as { objectUrls: { url: string; type: string }[] }).objectUrls);
}

async function open(page: Page, mawsd: Mawsd): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${mawsd.url}/s/${S}`);
  await mawsd.pair(page);
  await expect(card(page)).toBeVisible({ timeout: 20_000 });
}

test('a picture placed in the context is drawn in the text from a blob: address the page made of bytes it fetched with the credential; the placed recording asks for nothing before its press, then one authenticated fetch makes the one blob: address it plays from; the recording not placed has its row (L1, L9)', async ({ page, mawsd }) => {
  seed(mawsd);
  const asked = bodyRequests(page);
  const urls = await objectUrls(page);
  await open(page, mawsd);

  // the picture, where it stands in the text (a paragraph of its own, which Streamdown draws as the picture alone), at its own size
  const picture = context(page).locator('[data-attached-as="placed"] img');
  await expect(picture).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
  await expect(picture).toHaveAttribute('alt', PLACED.picture);
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => [image.complete, image.naturalWidth, image.naturalHeight]), { timeout: 10_000 }).toEqual([true, 160, 90]);
  expect(asked).toEqual([{ query: `?ref=${SHEET_MEDIA.picture.id}`, authorized: true }]);

  // the placed files have no row; the recording not placed has its row, saying video
  const rows = card(page).locator('[data-sheet-reference]');
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute('data-sheet-reference', SHEET_MEDIA.mp4.id);
  await expect(rows.getByRole('button').first()).toHaveText(/recordings\/run\.mp4\s*video/);

  // the recording: a tile, nothing of it asked for before its press
  const tile = context(page).getByRole('button', { name: `Play ${PLACED.recording}` });
  await expect(tile).toContainText('run.webm');
  // compact (the owner's ruling, "Compact, own size"): at most 320 px wide, 16:9
  const box = (await tile.boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(320);
  expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
  await page.waitForTimeout(500); // a read the page would make for a file it drew
  expect(asked.filter((entry) => entry.query.startsWith('?video='))).toEqual([]);
  await tile.click();
  const video = context(page).locator('video');
  await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState), { timeout: 10_000, message: 'the recording decoded' }).toBeGreaterThanOrEqual(2);
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10_000, message: 'the recording plays' }).toBeGreaterThan(0);
  expect(asked.filter((entry) => entry.query.startsWith('?video='))).toEqual([{ query: `?video=${SHEET_MEDIA.webm.id}`, authorized: true }]);
  // playing at its own size: the recording's natural width (160 px, narrower than the card), its aspect kept
  const drawn = await video.evaluate((element: HTMLVideoElement) => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height, natural: element.videoWidth, naturalHeight: element.videoHeight }));
  expect(drawn.natural).toBe(160);
  expect(Math.abs(drawn.width - drawn.natural)).toBeLessThanOrEqual(1);
  expect(drawn.width / drawn.height).toBeCloseTo(drawn.natural / drawn.naturalHeight, 1);

  // the player's one source is the one address the page made of the recording's bytes, typed as stored
  const source = await video.evaluate((element: HTMLVideoElement) => ({ src: element.getAttribute('src'), current: element.currentSrc, sources: element.querySelectorAll('source').length }));
  const made = (await urls()).filter((entry) => entry.type === 'video/webm');
  expect(made).toHaveLength(1);
  expect(source).toEqual({ src: made[0]!.url, current: made[0]!.url, sources: 0 });
  // and no element of the page loads a body from a route
  const routed = await page.evaluate(() => [...document.querySelectorAll('img, video, audio, source, iframe, object, embed')].map((element) => element.getAttribute('src') ?? element.getAttribute('data') ?? '').filter((src) => src.includes('/api/')));
  expect(routed).toEqual([]);
});

// The question sheet's C9, M8 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md §I7, picture 13, and E19): the
// card of the app's picture 10 on the page at the app's window size, the placed recording before its press and then
// playing, written beside the run's results (the gate's evidence keeps them). The recording is a second long and would
// end before the picture is taken, so the second sets its player to loop in the page; nothing in the product does.
test('the built look: the card with its placed picture and recording, the recording before its press and playing (C9: §I7 13, E19)', async ({ page, mawsd }) => {
  seed(mawsd, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${mawsd.url}/s/${S}`);
  await mawsd.pair(page);
  await expect(card(page)).toBeVisible({ timeout: 20_000 });
  const picture = context(page).locator('[data-attached-as="placed"] img');
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => [image.complete, image.naturalWidth]), { timeout: 15_000 }).toEqual([true, 160]);
  const tile = context(page).getByRole('button', { name: `Play ${PLACED.recording}` });
  await expect(tile).toBeVisible();
  const shot = async (name: string) => {
    await card(page).evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await page.mouse.move(1, 1);
    await page.waitForTimeout(400); // transitions settle
    await page.screenshot({ path: test.info().outputPath(`${name}.png`), animations: 'disabled', caret: 'hide' });
  };
  await shot('c9-13-page-placed');
  await tile.click();
  const video = context(page).locator('video');
  await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
  await video.evaluate((element: HTMLVideoElement) => {
    element.loop = true;
    return element.play();
  });
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState >= 2 && element.currentTime > 0 && !element.paused), { timeout: 10_000, message: 'the recording plays' }).toBe(true);
  await shot('c9-13-page-playing');
});

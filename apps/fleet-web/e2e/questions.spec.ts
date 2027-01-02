// Questions whole on the site (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md, acceptance 3 to 5), over a
// hub's copy: a question answered yesterday reads back with its answer and picture, for a sheet with nothing open, and
// counts nowhere; a question dismissed from its row leaves the list and its count at once, and comes back where the Mac
// refuses it; an open question's recording plays and seeks from the store's own route, and one the hub does not hold
// says where to watch it; the outline leads to a card; and an answer half written outlives a reload and not a sign-out.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from './fixtures';
import { SITE } from './rig';
import { loadScripted } from './scripted-load';
import { signedIn } from './signed';

const file = (name: string) => new Uint8Array(readFileSync(resolve(import.meta.dirname, '../../../test/fixtures/task-board/files', name)));
const OPEN = '5eed0000-0000-4000-8000-0000000c0001';
const DONE = '5eed0000-0000-4000-8000-0000000c0002';
const LEFT = '5eed0000-0000-4000-8000-0000000c0003'; // one question open, and one whose answer is queued

test('a sheet’s previous questions, recordings, outline and unsent answer, as the local page has them', async ({ browser, admin, rig }) => {
  test.setTimeout(150_000);
  const scripted = await loadScripted();
  const mac = await (await scripted.scriptedOrg(rig.hub, admin.keys)).machine('harbour');
  const [webm, png] = [file('run.webm'), file('console.png')];
  const sheet = scripted.pinSheet('mixed-video', OPEN);
  for (const question of sheet.open) for (const video of (question.videos ?? []) as { mediaType: string; [field: string]: unknown }[]) if (video.mediaType === 'video/webm') Object.assign(video, { sha256: createHash('sha256').update(webm).digest('hex'), bytes: webm.byteLength, size: webm.byteLength });
  await mac.sheets([{ model: sheet, files: [webm] }, { model: scripted.pinSheet('references', LEFT), files: [] }], 3);
  const { context, page } = await signedIn(browser, admin);
  page.setDefaultTimeout(20_000);
  const openSheet = () => page.goto(`${SITE}/machines/${mac.ref}/s/${OPEN}`);
  const written = page.locator('[data-sheet-question="q1"]').getByRole('textbox');
  try {
    await test.step('a sheet with nothing open stands folded below the open ones, and is in no count', async () => {
      await page.goto(`${SITE}/questions`);
      await expect(page.locator(`[data-sheet-overview] [data-sheet-session="${OPEN}"]`)).toBeVisible({ timeout: 20_000 });
      await mac.closed([{ sheet: DONE, n: 4, at: Date.now() - 86_400_000, question: 'Which pier should the late sailing use?', pick: 'Pier 2', text: 'It is lit after dark.', picture: png }]);
      await page.getByRole('button', { name: /closed in the last 14 days/ }).click();
      // the tab counts what the list of places does; the other specs' machines are in it
      await expect.poll(async () => (await page.title()).replace(/^\((\d+)\) Questions · Fleet$/, '$1')).toBe(await page.locator('[data-fleet-count="questions"]').textContent());
      await page.locator(`[data-closed-sheet="${DONE}"]`).getByRole('link').click();
      await page.getByRole('button', { name: 'Previous questions (1)' }).click();
      await page.getByRole('button', { name: /late sailing.*Pier 2/ }).click();
      const card = page.locator('[data-sheet-previous-card="q4"]');
      await expect(card).toContainText('It is lit after dark.');
      await expect.poll(() => card.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    });

    await test.step('a question dismissed from its row stands folded from then on, until its Mac refuses it', async () => {
      await page.goto(`${SITE}/questions`);
      const row = page.locator(`[data-sheet-overview] [data-sheet-session="${LEFT}"]`);
      const count = async () => Number(await page.locator('[data-fleet-count="questions"]').textContent());
      await expect(row).toContainText('1 question');
      const before = await count();
      await row.getByRole('link').focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await expect(row).toHaveCount(0);
      expect(await count()).toBe(before - 1);
      await page.getByRole('button', { name: /closed in the last 14 days/ }).click();
      await expect(page.locator(`[data-closed-sheet="${LEFT}"]`)).toContainText('1 answered · 1 dismissed · not picked up yet');
      const { press } = (await mac.handed()).find((handed) => handed.press.record === LEFT)!;
      expect(press.lines).toMatchObject([{ kind: 'dismiss', id: 'q1', bound: { id: 'q1' } }]);
      await mac.answer([{ v: 1, key: press.key, at: new Date().toISOString(), part: 'refusal', refusal: 'read-only' }]);
      await expect(row).toContainText('1 question');
      expect(await count()).toBe(before);
    });

    await test.step('an open question’s recording plays and seeks; one the hub does not hold says where to watch it', async () => {
      await openSheet();
      const card = page.locator('[data-sheet-question="q3"]');
      await expect(card.getByText('Watch this recording on harbour.').first()).toBeVisible({ timeout: 20_000 });
      const video = card.locator('video');
      const row = card.locator('[data-sheet-reference]', { hasText: 'login.webm' });
      await row.getByRole('button').first().click();
      const tile = row.getByRole('button', { name: /^Play / });
      await expect(tile.or(video).first()).toBeVisible();
      if (await tile.isVisible()) await tile.click();
      await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
      const seeked = await video.evaluate(async (element: HTMLVideoElement) => {
        element.pause();
        await new Promise((settled) => {
          element.addEventListener('seeked', settled, { once: true });
          element.currentTime = 0.5;
        });
        const part = await fetch(element.currentSrc, { headers: { range: 'bytes=100-199' } });
        return { at: element.currentTime, status: part.status, bytes: (await part.arrayBuffer()).byteLength };
      });
      expect(seeked).toEqual({ at: 0.5, status: 206, bytes: 100 });
    });

    await test.step('the outline stands beside the sheet and leads to a card', async () => {
      await page.getByRole('button', { name: 'Show questions' }).click();
      await page.locator('[data-outline-line="q2"]').click();
      await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-sheet-question]')?.getAttribute('data-sheet-question') ?? null)).toBe('q2');
    });

    await test.step('an answer half written is there after a reload, and gone after a sign-out', async () => {
      await written.fill('Not before the harbour ans');
      await page.reload();
      await expect(written).toHaveValue('Not before the harbour ans', { timeout: 20_000 });
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('menuitem', { name: 'Sign out' }).click();
      await page.getByTestId('sign-out-confirm').getByRole('button', { name: 'Sign out' }).click();
      await page.getByRole('button', { name: 'Sign in with your passkey' }).click({ timeout: 15_000 });
      await expect(page.locator('[data-fleet-shell]')).toBeVisible({ timeout: 15_000 });
      await openSheet();
      await expect(written).toHaveValue('', { timeout: 20_000 });
    });
  } finally {
    await context.close();
    mac.close();
  }
});

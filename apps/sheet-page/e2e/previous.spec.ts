// A session's previous questions on the page (the question sheet's C11; its §8, "Previous questions"), in a browser
// against a real daemon of the rig over a record the test seeds and closes as sminos closes one. What only a browser and
// the daemon together can say: a closed question's HTML preview runs at a ticket of the frame host as an open card's
// does, and a picture it captured, which no open question names any more, comes by the closed question's own route with
// the credential and is drawn from a blob: address under the page's content policy.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Request } from '@playwright/test';
import { placedFiles, placedQuestion, SHEET_MEDIA } from '../../../test/support/sheet-files';
import { MOCKUP_RAN, settingsQuestion } from '../../../test/support/sheet-html';
import { closeWhole } from '../../../test/support/sheet-records';
import { expect, test, violationsOf } from './fixtures';
import { question, questionRecord, type Question } from './records';

const S = '5eed0000-0000-4000-8000-0000000000d1';

test('previous questions: folded under the open one, newest first; an answered one opens with the picked mockup running, and a dismissed one with its picture, fetched by its own route with the credential (C11)', async ({ page, mawsd }) => {
  questionRecord(mawsd.home, S, [settingsQuestion(1), placedQuestion(2, 'run.webm')].map((stored) => stored as unknown as Question).concat(question(3)));
  for (const [path, bytes] of Object.entries(placedFiles())) {
    const file = join(mawsd.home, 'sheet', S, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  closeWhole(mawsd.home, S, 'q1', '2026-12-20T09:00:00.000Z', { picks: ['Tabs'], text: 'Keep the search field on top.' });
  closeWhole(mawsd.home, S, 'q2', '2026-12-20T10:00:00.000Z', 'dismissed');
  const violations = await violationsOf(page.context());
  const bodies: { at: string; authorized: boolean }[] = [];
  page.on('request', (request: Request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/body')) bodies.push({ at: `${url.pathname}${url.search}`, authorized: (request.headers().authorization ?? '').startsWith('Bearer ') });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${mawsd.url}/s/${S}`);
  await mawsd.pair(page);
  await expect(page.locator('[data-sheet-question="q3"]')).toBeVisible({ timeout: 20_000 });

  const fold = page.getByRole('button', { name: 'Previous questions (2)' });
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await fold.click();
  const lines = page.locator('[data-sheet-previous-line]');
  await expect(lines).toHaveCount(2);
  expect(await lines.evaluateAll((all) => all.map((line) => line.getAttribute('data-sheet-previous-line')))).toEqual(['q2', 'q1']);

  await lines.last().getByRole('button').first().click();
  const frame = page.locator('[data-sheet-previous-card="q1"] [data-sheet-preview] iframe');
  await expect(frame).toHaveAttribute('src', new RegExp(`^http://sealed-frame\\.localhost:${mawsd.port}/[A-Za-z0-9_-]{43}$`), { timeout: 15_000 });
  await expect(frame.contentFrame().locator(MOCKUP_RAN.tabs).first()).toBeAttached({ timeout: 15_000 }); // the picked option's, its own script run

  await lines.first().getByRole('button').first().click();
  const picture = page.locator('[data-sheet-previous-card="q2"] [data-sheet-markdown] img');
  await expect(picture).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => [image.complete, image.naturalWidth]), { timeout: 10_000 }).toEqual([true, 160]);
  expect(bodies).toEqual([{ at: `/api/sheets/${S}/closed/q2/body?ref=${SHEET_MEDIA.picture.id}`, authorized: true }]); // and nothing asked for its recordings
  expect(await violations()).toEqual([]);
});

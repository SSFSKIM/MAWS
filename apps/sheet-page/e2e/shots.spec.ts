// Pictures of the built page, for a person to look at (the composite's writer's hand-off), taken only where
// SHEET_SHOTS names a directory to write them to: a hand run on a Mac. The gate leaves it unset, so it writes none and
// this spec is skipped there. The screens: the pairing screen; the overview; a sheet of eight questions at 1440 px with
// the outline closed, then open; the drawer at 480 px; the band when MAWS is not reachable; and "Your answers are
// being sent." after a reload while a Send is held. The Task Board's (docs/doperpowers/plans/2026-11-28-task-board-b2-
// local-page.md M4, K1): the list beside a card at 1280 px, the list alone and a task at its own address at 480 px, a
// stopped asker's wake, and the closed tab. The question sheet's C9 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md
// §I7, pictures 7 and 9, and the figure): the card with two HTML previews, the first option picked; a preview whose frame
// never came, "Not run here." over its text; and the time from a pick to its frame's first height on the page, five
// times a mockup, written beside the pictures as c9-frame-times-page.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { frameTimes } from '../../../e2e/support/frame-times';
import { dashboardQuestion, MOCKUP_RAN, MOCKUPS, settingsQuestion, timingQuestion } from '../../../test/support/sheet-html';
import { copyRecord, question, questionRecord, type Question } from './records';
import { startMawsd } from './rig';

const OUT = process.env.SHEET_SHOTS;
const HELD = '5eed0000-0000-4000-8000-0000000000a1';
const NOBODY = '5eed0000-0000-4000-8000-0000000000a2';
const EIGHT = '5eed0000-0000-4000-8000-0000000000b8';

test.skip(!OUT, 'SHEET_SHOTS names no directory');

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(400); // transitions settle
  await page.screenshot({ path: join(OUT!, `${name}.png`) });
};

test('the page’s screens, pictured', async ({ page }) => {
  mkdirSync(OUT!, { recursive: true });
  const mawsd = await startMawsd({ barrier: true, sessions: [{ session: HELD, title: 'Winter timetable import', held: true }, { session: NOBODY, title: 'Fare table cleanup', held: false }] });
  try {
    copyRecord(mawsd.home, 'references', HELD);
    copyRecord(mawsd.home, 'references', NOBODY);
    questionRecord(mawsd.home, EIGHT, Array.from({ length: 8 }, (_, i) => question(i + 1, i === 3 ? { asker: { agentId: 'a1b2c3', name: 'reviewer' } } : {})));
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto(`${mawsd.url}/`);
    await expect(page.getByRole('heading', { name: 'Pair this browser' })).toBeVisible();
    await shot(page, 'pairing');
    await mawsd.pair(page);
    await expect(page.locator(`[data-sheet-session="${NOBODY}"]`)).toBeVisible({ timeout: 20_000 });
    await shot(page, 'overview');

    await page.goto(`${mawsd.url}/s/${EIGHT}`);
    await expect(page.locator('[data-sheet-question="q8"]')).toBeAttached({ timeout: 20_000 });
    await page.getByRole('radio', { name: 'Way 2a' }).click();
    await shot(page, 'sheet-1440-outline-closed');
    await page.getByRole('banner').getByRole('button', { name: 'Show questions' }).click();
    await expect(page.locator('[data-sheet-outline="beside"]')).toBeVisible();
    await shot(page, 'sheet-1440-outline-open');
    await page.getByRole('banner').getByRole('button', { name: 'Hide questions' }).click();

    await page.setViewportSize({ width: 480, height: 860 });
    await page.getByRole('banner').getByRole('button', { name: 'Show questions' }).click();
    await expect(page.locator('[data-sheet-outline="drawer"]')).toBeVisible();
    await shot(page, 'drawer-480');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1440, height: 900 });

    // a Send held at the barrier, and the page reloaded: this window did not make it, and it is younger than 35 s
    await page.getByLabel('Your answer to q3').fill('As the harbour office does it');
    await page.locator('[data-sheet-foot]').getByRole('button', { name: /^Send/ }).click();
    await page.reload();
    await expect(page.locator('[data-sheet-foot]')).toHaveText('Your answers are being sent.', { timeout: 20_000 });
    await shot(page, 'being-sent');
    mawsd.release();

    await mawsd.stop();
    await expect(page.locator('[data-sheet-band]')).toBeVisible({ timeout: 20_000 });
    await shot(page, 'band-not-connected');
  } finally {
    await mawsd.dispose();
  }
});

test('the board’s screens, pictured', async ({ page }) => {
  mkdirSync(OUT!, { recursive: true });
  const asker = '5eed0000-0000-4000-8000-0000000000a1';
  const mawsd = await startMawsd({ board: { store: 'done-current', side: 'before', targets: { [asker]: { state: 'running', project_name: 'quayside' } } } });
  try {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(`${mawsd.url}/tasks/t1`);
    await mawsd.pair(page);
    await expect(page.locator('[data-task-card="t1"]')).toBeVisible({ timeout: 20_000 });
    await shot(page, 'board-1280');
    mawsd.board.targets({ [asker]: { state: 'stopped', wake: 'woken', thread: '7d000000-0000-4000-8000-0000000000b9', project: 'harbour', project_name: 'quayside' } });
    await expect(page.locator('[data-task-card="t1"]').getByRole('checkbox')).toBeVisible({ timeout: 10_000 });
    await shot(page, 'board-1280-wake');
    mawsd.board.replace('done-current', 'after'); // t1 done: a closed row to picture
    await page.getByRole('tab', { name: 'Closed' }).click();
    await expect(page.locator('[data-task-row="t1"]')).toBeVisible({ timeout: 10_000 });
    await shot(page, 'board-1280-closed');
    await page.setViewportSize({ width: 480, height: 860 });
    await page.goto(`${mawsd.url}/tasks`);
    await expect(page.locator('[data-task-row="t2"]')).toBeVisible({ timeout: 20_000 });
    await shot(page, 'board-480-list');
    await page.locator('[data-task-row="t2"]').click();
    await expect(page.locator('[data-task-card="t2"]')).toBeVisible();
    await shot(page, 'board-480-task');
  } finally {
    await mawsd.dispose();
  }
});

test('the question sheet’s HTML previews, pictured and timed (C9)', async ({ page }) => {
  test.setTimeout(240_000);
  mkdirSync(OUT!, { recursive: true });
  const HTML = '5eed0000-0000-4000-8000-0000000000c9';
  const mawsd = await startMawsd();
  try {
    questionRecord(mawsd.home, HTML, [settingsQuestion(1), dashboardQuestion(2), timingQuestion(3)] as unknown as Question[]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${mawsd.url}/s/${HTML}`);
    await mawsd.pair(page);
    const card = (id: string) => page.locator(`[data-sheet-question="${id}"]`);
    const preview = (id: string) => card(id).locator('[data-sheet-preview]');
    await expect(card('q1')).toBeVisible({ timeout: 20_000 });

    // 7: the first option picked, its mockup running under the options
    await card('q1').getByRole('radio', { name: /^Sidebar/ }).click();
    await expect(preview('q1')).toHaveAttribute('data-sheet-preview', 'Sidebar');
    await expect(preview('q1').locator('iframe').contentFrame().locator(MOCKUP_RAN.sidebar).first()).toBeAttached({ timeout: 15_000 });
    await card('q1').evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await page.mouse.move(1, 1);
    await shot(page, 'c9-7-page-wide-sidebar');

    // the figure, on the timing question's card
    await card('q3').evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await expect(preview('q3').locator('iframe').contentFrame().locator(MOCKUP_RAN.sidebar).first()).toBeAttached({ timeout: 15_000 });
    const figure = await frameTimes(card('q3'));
    writeFileSync(join(OUT!, 'c9-frame-times-page.json'), `${JSON.stringify(figure, null, 1)}\n`);
    console.log(`[c9] from a pick to its frame’s first height on the page, ms: ${JSON.stringify(figure)}`);

    // 9: the frame host answers nothing, so the second option's frame is minted twice and never reports: its text under
    // "Not run here."
    await page.route((url) => url.hostname === 'sealed-frame.localhost', (route) => route.fulfill({ status: 404, body: '' }));
    await card('q1').evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await card('q1').getByRole('radio', { name: /^Tabs/ }).click();
    const notRun = preview('q1').locator('[data-sheet-not-run]');
    await expect(notRun, 'drawn as its text once both tries are spent').toBeVisible({ timeout: 40_000 });
    await expect(notRun).toContainText('Not run here.');
    expect(await notRun.locator('code').evaluate((code) => code.textContent)).toBe(MOCKUPS.tabs);
    await page.mouse.move(1, 1);
    await shot(page, 'c9-9-page-not-run');
  } finally {
    await mawsd.dispose();
  }
});

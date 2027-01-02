// The overview on the page (M4; A.b; F8): with no app attached, the daemon's own discovery
// tells a held session from one nobody holds (T29), and the overview lists the first with the running and the second
// under "Stopped"; a row is a link to its sheet; the tab's title carries the count; and a row's questions dismissed from it
// leave the list for its fold, though their session is stopped.
import { BAR, expect, test } from './fixtures';
import { copyRecord, inboxOf } from './records';
import { startMawsd, type Mawsd } from './rig';

const HELD = '5eed0000-0000-4000-8000-0000000000a1';
const NOBODY = '5eed0000-0000-4000-8000-0000000000a2';

async function seeded(): Promise<Mawsd> {
  const mawsd = await startMawsd({
    sessions: [
      { session: HELD, title: 'Winter timetable import', held: true },
      { session: NOBODY, title: 'Fare table cleanup', held: false },
    ],
  });
  return mawsd;
}

test('lists a held session with the running and one nobody holds under Stopped, each row a link to its sheet', async ({ page }) => {
  const mawsd = await seeded();
  try {
    copyRecord(mawsd.home, 'references', HELD);
    copyRecord(mawsd.home, 'references', NOBODY);
    await page.goto(`${mawsd.url}/`);
    await mawsd.pair(page);
    const running = page.getByRole('list', { name: 'Running' });
    const stopped = page.getByRole('list', { name: 'Stopped' });
    await expect(stopped.locator(`[data-sheet-session="${NOBODY}"]`)).toBeVisible({ timeout: 30_000 }); // once the index holds both
    await expect(running.locator(`[data-sheet-session="${HELD}"]`)).toBeVisible();
    await expect(running.locator('li')).toHaveCount(1);
    await expect(stopped.locator('li')).toHaveCount(1);
    await expect(page).toHaveTitle('(4) Sheet');

    const row = running.getByRole('link');
    await expect(row).toHaveAttribute('href', `/s/${HELD}`);
    await row.click();
    await expect(page).toHaveURL(`${mawsd.url}/s/${HELD}`);
    const bar = page.getByRole(BAR);
    await expect(bar.getByText('Winter timetable import')).toBeVisible();
    await expect(bar.getByText('stopped', { exact: true })).toHaveCount(0);
    await expect(page.locator('[data-sheet-question]')).toHaveCount(2);
    await expect(page).toHaveTitle('(2) Winter timetable import · Sheet');

    await bar.getByRole('link', { name: 'All sessions' }).click();
    await stopped.getByRole('link').click();
    await expect(page.getByRole(BAR).getByText('Fare table cleanup')).toBeVisible();
    await expect(page.getByRole(BAR).getByText('stopped', { exact: true })).toBeVisible();

    await bar.getByRole('link', { name: 'All sessions' }).click();
    await stopped.getByRole('button', { name: /^Dismiss 2:/ }).click();
    await stopped.getByRole('button', { name: /^Dismiss all 2\?:/ }).click();
    await expect(stopped).toHaveCount(0);
    await expect(page).toHaveTitle('(2) Sheet');
    expect(inboxOf(mawsd.home, NOBODY).map(({ kind, id }) => [kind, id])).toEqual([['dismiss', 'q1'], ['dismiss', 'q2']]);
    await page.getByRole('button', { name: 'Answered or dismissed (1)' }).click();
    await expect(page.getByRole('link', { name: /Fare table cleanup.*2 dismissed · not picked up yet/ })).toHaveAttribute('href', `/s/${NOBODY}`);
  } finally {
    await mawsd.dispose();
  }
});

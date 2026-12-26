// The resume chooser end to end (the P2 spec docs/doperpowers/plans/2026-10-08-p2-daily-driver.md, child P2-D, G1 to
// G5; charter §5.1 as amended 2026-10-01, W11, I7): on the stub scenario, the search icon on an expanded project's row
// opens the chooser in X19's library box, scoped to the project. A search narrows it; the preview shows the cached facts
// at once and the recent turns read from the scenario's engine transcript (`session.recentTurns`), starting no engine and
// leaving the session unread; Enter opens in the current tab. That `/resume` opens the same chooser is
// widgets.spec.ts's, and what it does from there src/renderer/src/widgets/SessionWidgets.test.tsx's.
import { expect, test, type Page } from '@playwright/test';
import { clickRevealed } from './support/hover';
import { launchMaws } from './support/launch';
import { openProject, projectLine, projectRow } from './support/sidebar';

const SHELL_ENV = { MAWS_SESSION_SOURCE: 'stub:test/fixtures/shell/nine-sessions.json', MAWS_SCENARIO_CLOCK: 'manual' };
const FIX = 'Fix sidebar drag'; // unread, its transcript test/fixtures/transcripts/w1-steer-next-disk.jsonl

const chooser = (page: Page) => page.getByRole('dialog', { name: 'Resume session' });
const options = (page: Page) => chooser(page).getByRole('option');

async function openFromSidebar(page: Page): Promise<void> {
  await openProject(page, 'MAWS');
  const row = projectRow(page, 'MAWS');
  await clickRevealed(projectLine(row), row.getByRole('button', { name: 'Resume a session in MAWS' }));
  await expect(chooser(page)).toBeVisible();
}

test('resume chooser from the sidebar: library box, search, the lazy preview, Enter in the current tab', async () => {
  const maws = await launchMaws({ env: SHELL_ENV });
  try {
    const { page } = maws;
    await expect(page.getByTestId('sidebar-tree')).toBeVisible({ timeout: 15_000 });
    await openFromSidebar(page);
    const dialog = chooser(page);
    await expect(dialog).toHaveAttribute('data-widget-size', 'library');
    const box = (await dialog.boundingBox())!;
    expect(box.width, 'wider than the 560 px utility box').toBeGreaterThan(600);
    await expect(dialog.getByTestId('resume-scope')).toHaveText('MAWS');
    await expect(options(page)).toHaveCount(4);
    await expect(dialog.getByRole('combobox', { name: 'Search by title, folder, or branch' })).toBeFocused();

    await page.keyboard.type('drag');
    await expect(options(page)).toHaveCount(1);
    await expect(options(page).first()).toContainText(FIX);
    const preview = dialog.getByTestId('resume-preview');
    await expect(preview).toContainText('Folder/private/tmp/maws-probe-qqboLh'); // the record's own directory
    await expect(preview).toContainText('Last active');
    const turns = preview.getByTestId('resume-turns');
    await expect(turns).toContainText('Count to 8 with separate Bash sleep 1 calls');
    await expect(turns).toContainText('8 tool calls');
    await expect(turns).toContainText('COUNTED');
    // previewing an unread session leaves it unread
    const unread = await page.evaluate(async (title) => {
      const listed = await window.maws.invoke('session.list', {});
      return listed.ok ? listed.value.sessions.find((session) => session.title.text === title)?.unread : null;
    }, FIX);
    expect(unread).toBe(true);

    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('tab', { name: FIX, exact: true })).toHaveAttribute('aria-selected', 'true');
    expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
  } finally {
    await maws.cleanup();
  }
});

// Pictures of the Inbox over invented work (support/inbox-scene.ts), in both themes, to judge beside the approved drawing
// (mockups/inbox/inbox.html): as the page at the drawing's size and at 900 px, and as a tab at 380 px. On a Mac:
//   scripts/e2e-build.sh plain
//   INBOX_OUT=/absolute/empty/folder pnpm exec playwright test -c playwright.inbox.config.ts
// INBOX_ONLY names scenes to take, comma-separated.
import { mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { invoke, value } from './support/c7-replay';
import { ASKS, inboxScene, rowOf, type InboxScene } from './support/inbox-scene';
import { launchMaws, type MawsLaunch } from './support/launch';
import { clearToasts } from './support/maws-tools';
import { sidebarRow } from './support/sidebar';

const OUT = process.env.INBOX_OUT ?? '';
const ONLY = process.env.INBOX_ONLY?.split(',') ?? null;

const inbox = (page: Page) => page.locator('[data-inbox]').filter({ visible: true });
const kind = (page: Page, name: string) => inbox(page).getByRole('group', { name: 'Show', exact: true }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
const project = async (page: Page, name: string) => {
  const row = inbox(page).getByRole('navigation', { name: 'Projects', exact: true }).getByRole('button', { name: new RegExp(`^${name}`) });
  if (!(await row.isVisible())) await inbox(page).getByRole('button', { name: /^Projects: / }).click();
  await row.click();
};
const away = async (page: Page) => {
  await page.mouse.move(120, 20);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};
const top = (page: Page) => page.evaluate(() => document.querySelectorAll('[data-inbox-list]').forEach((list) => list.scrollTo(0, 0)));

const SCENES: { name: string; size?: [number, number]; draw(page: Page, scene: InboxScene): Promise<void> }[] = [
  { name: 'project', draw: async (page) => { await rowOf(page).click(); await project(page, 'palladion'); } },
  { name: 'project-chosen', draw: async (page) => void (await inbox(page).getByRole('radio', { name: 'The changed frame' }).click()) },
  { name: 'all', draw: async (page) => { await project(page, 'All projects'); } },
  { name: 'all-preview', draw: async (page) => void (await inbox(page).locator('[data-inbox-kind="questions"]').filter({ hasText: 'picked first' }).evaluate((card) => card.scrollIntoView({ block: 'start' }))) },
  { name: 'messages', draw: async (page) => kind(page, 'Messages') },
  { name: 'long-message', draw: async (page) => { await project(page, 'orchard'); } },
  { name: 'questions', draw: async (page) => { await project(page, 'All projects'); await kind(page, 'Questions'); } },
  { name: 'tasks', draw: async (page) => kind(page, 'Tasks') },
  { name: 'task-card', draw: async (page) => { await kind(page, 'All'); await inbox(page).locator('[data-inbox-item^="task:"]').first().getByRole('button', { name: /^Open the task/ }).click(); await expect(inbox(page).locator('[data-task-card]')).toBeVisible(); } },
  { name: 'empty', draw: async (page) => { await inbox(page).locator('[data-inbox-back]').click(); await project(page, 'journal'); } },
  { name: 'narrow', size: [900, 720], draw: async (page) => { await project(page, 'palladion'); } },
];
const TAB: { name: string; draw(page: Page): Promise<void> }[] = [
  { name: 'tab', draw: async () => {} },
  { name: 'tab-projects', draw: async (page) => void (await inbox(page).getByRole('button', { name: /^Projects: / }).click()) },
  { name: 'tab-all', draw: async (page) => { await inbox(page).getByRole('navigation', { name: 'Projects', exact: true }).getByRole('button', { name: /^All projects/ }).click(); } },
  { name: 'tab-preview', draw: async (page) => void (await inbox(page).locator('[data-inbox-kind="questions"]').filter({ hasText: 'picked first' }).evaluate((card) => card.scrollIntoView({ block: 'start' }))) },
  { name: 'tab-long-message', draw: async (page) => void (await inbox(page).locator('[data-message]').filter({ hasText: 'The new layout is ready' }).evaluate((message) => message.scrollIntoView({ block: 'start' }))) },
  { name: 'tab-task', draw: async (page) => { await top(page); await inbox(page).locator('[data-inbox-item^="task:"]').first().getByRole('button', { name: /^Open the task/ }).click(); await expect(inbox(page).locator('[data-task-card]')).toBeVisible(); } },
];

async function resize(maws: MawsLaunch, [width, height]: [number, number]) {
  await maws.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size[0]!, size[1]!), [width, height]);
  await maws.page.waitForFunction((want) => Math.abs(window.innerWidth - want) < 2, width);
}
async function shoot(maws: MawsLaunch, name: string) {
  const { page } = maws;
  await away(page);
  for (const theme of ['light', 'dark'] as const) {
    value(await invoke(page, 'settings.set', { theme }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(OUT, `${name}-${theme}.png`), animations: 'disabled' });
  }
}

test('the Inbox', async () => {
  if (!isAbsolute(OUT)) throw new Error('Use an absolute INBOX_OUT');
  mkdirSync(OUT, { recursive: true });
  const scene = inboxScene();
  const missed: string[] = [];
  try {
    const maws = await launchMaws({ env: scene.env, prepare: scene.prepare });
    const { page } = maws;
    const take = async (name: string, draw: () => Promise<void>) => {
      try {
        await draw();
        if (ONLY === null || ONLY.includes(name)) await shoot(maws, name);
      } catch (error) {
        missed.push(`${name}: ${String(error)}`);
        await page.screenshot({ path: join(OUT, `${name}-stuck.png`) });
      }
    };
    try {
      await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFocusable(false)); // unfocused, nothing is read by being looked at
      await scene.open(maws);
      await clearToasts(page);
      await resize(maws, [1380, 860]);
      for (const { name, size, draw } of SCENES) {
        if (size) await resize(maws, size);
        await take(name, () => draw(page, scene));
      }
      await resize(maws, [1380, 860]);
      await page.keyboard.press('Escape');
      await (await sidebarRow(page, ASKS)).click();
      await rowOf(page).click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Open as a tab', exact: true }).click();
      const tab = page.locator('[data-page-tab="taskBoard"]');
      await expect(tab).toBeVisible();
      const handle = (await page.getByRole('separator', { name: 'Resize right panel' }).boundingBox())!;
      const [x, y] = [handle.x + handle.width / 2, handle.y + 200];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + (await tab.boundingBox())!.width - 380, y, { steps: 6 });
      await page.mouse.up();
      for (const { name, draw } of TAB) await take(name, () => draw(page));
      expect(await tab.evaluate((element) => element.scrollWidth - element.clientWidth), 'nothing wider than the tab').toBe(0);
      expect(maws.consoleErrors()).toEqual([]);
    } finally {
      await maws.cleanup();
    }
  } finally {
    scene.stop();
  }
  expect(missed).toEqual([]);
});

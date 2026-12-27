// Pictures of the Fleet page over invented work (support/fleet-scene.ts), in both themes, to judge beside the approved
// drawing (mockups/fleet/fleet.html): as the page at 1440 and 1100 px, and as a tab, down to 380 px. On a Mac:
//   scripts/e2e-build.sh plain
//   FLEET_OUT=/absolute/empty/folder pnpm exec playwright test -c playwright.fleet.config.ts
// FLEET_ONLY names scenes to keep, comma-separated.
import { mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { invoke, value } from './support/c7-replay';
import { ASKING, ASKS, fleetScene, LEAD, rowOf, STOPPED } from './support/fleet-scene';
import { launchMaws, type MawsLaunch } from './support/launch';
import { clearToasts } from './support/maws-tools';
import { sidebarRow } from './support/sidebar';

const OUT = process.env.FLEET_OUT ?? '';
const ONLY = process.env.FLEET_ONLY?.split(',') ?? null;

const fleet = (page: Page) => page.locator('[data-fleet]').filter({ visible: true });
const part = (page: Page, name: string) => page.locator('[data-fleet-bar]').filter({ visible: true }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
const row = (page: Page, title: string): Locator => fleet(page).locator('[data-fleet-session]').filter({ hasText: title }).first();
const status = (page: Page) => page.locator('[data-fleet-status]').filter({ visible: true });
const away = async (page: Page) => {
  await page.mouse.move(700, 22);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};

type Scene = { name: string; size?: [number, number]; still?: true; draw(page: Page): Promise<void> }; // `still`: the pointer and the focus stay where the scene left them
const SCENES: Scene[] = [
  { name: 'fleet', draw: async (page) => { await rowOf(page).click(); await expect(row(page, LEAD)).toBeVisible(); } },
  { name: 'fleet-hover', still: true, draw: async (page) => { await row(page, LEAD).hover(); await page.waitForTimeout(1_500); } },
  { name: 'fleet-team', draw: async (page) => void (await fleet(page).locator('[data-fleet-team]').first().getByRole('button', { name: /team|members/i }).first().click()) },
  { name: 'fleet-menu', still: true, draw: async (page) => { await row(page, 'river-audit').click({ button: 'right' }); await expect(page.getByRole('menu')).toBeVisible(); } },
  { name: 'status', draw: async (page) => { await page.keyboard.press('Escape'); await row(page, LEAD).click(); await expect(status(page)).toBeVisible(); } },
  { name: 'status-asks', draw: async (page) => { await page.keyboard.press('Escape'); await row(page, ASKING).click(); await expect(status(page)).toBeVisible(); } },
  { name: 'status-stopped', draw: async (page) => { await page.keyboard.press('Escape'); await row(page, STOPPED).click(); await expect(status(page)).toBeVisible(); } },
  { name: 'fleet-1100', size: [1100, 760], draw: async (page) => { await page.keyboard.press('Escape'); await expect(status(page)).toHaveCount(0); } },
  { name: 'messages', size: [1440, 900], draw: async (page) => part(page, 'Messages') },
  { name: 'messages-members', draw: async (page) => void (await fleet(page).getByRole('button', { name: /inside teams/ }).first().click()) },
  { name: 'questions', draw: async (page) => part(page, 'Questions') },
  { name: 'tasks', draw: async (page) => part(page, 'Tasks') },
  { name: 'task', draw: async (page) => { await fleet(page).locator('[data-task-row]').first().click(); await expect(page.locator('[data-task-card]')).toBeVisible(); } },
  { name: 'messages-1100', size: [1100, 760], draw: async (page) => { await page.keyboard.press('Escape'); await expect(page.locator('[data-task-card]')).toHaveCount(0); await part(page, 'Messages'); } },
  { name: 'questions-1100', draw: async (page) => part(page, 'Questions') },
  { name: 'tasks-1100', draw: async (page) => part(page, 'Tasks') },
];
const TAB: Scene[] = [
  { name: 'tab', draw: async (page) => part(page, 'Fleet') },
  { name: 'tab-status', draw: async (page) => { await row(page, LEAD).click(); await expect(status(page)).toBeVisible(); } },
  { name: 'tab-messages', draw: async (page) => { await page.keyboard.press('Escape'); await part(page, 'Messages'); } },
  { name: 'tab-questions', draw: async (page) => part(page, 'Questions') },
  { name: 'tab-tasks', draw: async (page) => part(page, 'Tasks') },
];

async function resize(maws: MawsLaunch, [width, height]: [number, number]) {
  await maws.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size[0]!, size[1]!), [width, height]);
  await maws.page.waitForFunction((want) => Math.abs(window.innerWidth - want) < 2, width);
}
async function shoot({ page }: MawsLaunch, name: string, still: boolean) {
  if (!still) await away(page);
  for (const theme of ['light', 'dark'] as const) {
    value(await invoke(page, 'settings.set', { theme }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(OUT, `${name}-${theme}.png`), animations: 'disabled' });
  }
}

test('the Fleet page', async () => {
  if (!isAbsolute(OUT)) throw new Error('Use an absolute FLEET_OUT');
  mkdirSync(OUT, { recursive: true });
  const scene = fleetScene();
  const missed: string[] = [];
  try {
    const maws = await launchMaws({ env: scene.env, prepare: scene.prepare });
    const { page } = maws;
    const take = async ({ name, still, draw }: Scene) => {
      try {
        await draw(page);
        if (ONLY === null || ONLY.includes(name)) await shoot(maws, name, still === true);
      } catch (error) {
        missed.push(`${name}: ${String(error)}`);
        await page.screenshot({ path: join(OUT, `${name}-stuck.png`) });
      }
    };
    try {
      await scene.open(maws);
      await clearToasts(page);
      await page.evaluate(() => void (document.hasFocus = () => false)); // a window behind another: nothing is read by being drawn
      await resize(maws, [1440, 900]);
      await take({ name: 'sidebar', draw: async () => {} });
      for (const each of SCENES) {
        if (each.size) await resize(maws, each.size);
        await take(each);
      }
      await resize(maws, [1440, 900]);
      await page.locator('[data-toolbar] [data-page-title]').getByRole('button', { name: 'Back', exact: true }).click();
      await (await sidebarRow(page, ASKS)).click();
      await rowOf(page).click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Open as a tab', exact: true }).click();
      const tab = page.locator('[data-page-tab="taskBoard"]');
      await expect(tab).toBeVisible();
      const drag = async (width: number) => {
        const handle = (await page.getByRole('separator', { name: 'Resize right panel' }).boundingBox())!;
        const [x, y] = [handle.x + handle.width / 2, handle.y + 200];
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + (await tab.boundingBox())!.width - width, y, { steps: 6 });
        await page.mouse.up();
      };
      await take({ name: 'tab-wide', draw: async () => {} });
      await drag(380);
      for (const each of TAB) await take(each);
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

// Pictures of the Pull requests page and of one pull request over invented work (support/pulls-scene.ts), in both themes,
// at 1440 and with the window narrowed until the one pull request is about 390 wide. On a Mac:
//   scripts/e2e-build.sh plain
//   PULLS_OUT=/absolute/empty/folder pnpm exec playwright test -c playwright.pulls.config.ts
// PULLS_ONLY names scenes to take, comma-separated.
import { mkdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { invoke, value } from './support/c7-replay';
import { launchMaws, type MawsLaunch } from './support/launch';
import { clearToasts } from './support/maws-tools';
import { pullsScene } from './support/pulls-scene';

const OUT = process.env.PULLS_OUT ?? '';
const ONLY = process.env.PULLS_ONLY?.split(',') ?? null;
const viewOf = (page: Page) => page.getByRole('region', { name: /^Pull request / });
const away = (page: Page) => page.mouse.move(720, 12);
async function closeAll(page: Page) {
  for (const role of ['menu', 'dialog'] as const) if (await page.getByRole(role).count()) await page.keyboard.press('Escape');
}
async function openOne(page: Page, title: string, part?: string) {
  await closeAll(page);
  if (await viewOf(page).count()) await viewOf(page).getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('row', { name: new RegExp(`^${title}`) }).click();
  await expect(viewOf(page).getByRole('heading', { name: title })).toBeVisible();
  if (part !== undefined) await viewOf(page).getByRole('tab', { name: new RegExp(`^${part}`) }).click();
  await away(page);
}

const SCENES: Record<string, (page: Page) => Promise<void>> = {
  list: (page) => away(page),
  'list-pointed': async (page) => {
    await page.getByRole('row', { name: /^Read older pages/ }).hover();
  },
  'one-overview': (page) => openOne(page, 'Let every session keep its own tabs'),
  'one-conversation': (page) => openOne(page, 'Let every session keep its own tabs', 'Conversation'),
  'one-checks-failing': async (page) => {
    await openOne(page, 'Show running agents under the message box', 'Checks');
    await viewOf(page).getByRole('button', { name: 'Log of Unit tests' }).click();
    await expect(viewOf(page).getByText('keeps the order')).toBeVisible();
    await away(page);
  },
  'one-files': async (page) => {
    await openOne(page, 'Let every session keep its own tabs', 'Files');
    await viewOf(page).getByRole('button', { name: /^shell\/space\.ts/ }).click();
    await away(page);
  },
  'one-conflict': (page) => openOne(page, 'Stop agents from reading old message logs'),
  'one-stranger': (page) => openOne(page, 'Fix a typo in the README'),
  'ask-merge': async (page) => {
    await openOne(page, 'Read older pages from the index');
    await viewOf(page).getByRole('button', { name: 'Merge', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  },
  'one-menu': async (page) => {
    await openOne(page, 'Read older pages from the index');
    await viewOf(page).getByRole('button', { name: 'More', exact: true }).click();
    await expect(page.getByRole('menu')).toBeVisible();
  },
  several: async (page) => {
    await closeAll(page);
    await viewOf(page).getByRole('button', { name: 'Close', exact: true }).click();
    for (const title of ['Read older pages', 'Use the faster', 'Show running']) await page.getByRole('checkbox', { name: new RegExp(`^Select ${title}`) }).click();
    await page.getByRole('button', { name: 'Merge the ready ones' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  },
};

async function resize(maws: MawsLaunch, width: number, height: number) {
  await maws.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size.width, size.height), { width, height });
  await maws.page.waitForFunction((want) => Math.abs(window.innerWidth - want) < 2, width);
}
const settled = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

test('pull requests, pictured', async () => {
  if (!isAbsolute(OUT)) throw new Error('Use an absolute PULLS_OUT');
  mkdirSync(OUT, { recursive: true });
  const scene = pullsScene();
  try {
    const maws = await launchMaws({ env: { ...scene.env, MAWS_E2E_FOREGROUND: '0' }, prepare: scene.prepare });
    try {
      await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFocusable(false));
      await scene.open(maws.page);
      await clearToasts(maws.page);
      for (const [name, draw] of Object.entries(SCENES)) {
        if (ONLY !== null && !ONLY.includes(name)) continue;
        await draw(maws.page);
        for (const [size, width, height] of [['wide', 1440, 900], ['narrow', 700, 900]] as const) {
          await resize(maws, width, height);
          for (const theme of ['light', 'dark'] as const) {
            value(await invoke(maws.page, 'settings.set', { theme }));
            if (name === 'list-pointed') await draw(maws.page);
            await settled(maws.page);
            const view = viewOf(maws.page);
            if (await view.count()) {
              const over = await view.evaluate((element) => Array.from(element.querySelectorAll<HTMLElement>('*')).filter((each) => each.scrollWidth > each.clientWidth + 1 && getComputedStyle(each).overflowX === 'visible' && each.clientWidth > 0).map((each) => `${each.tagName} ${each.className}`.slice(0, 120)));
              expect.soft(over, `${name} ${size}: nothing runs past its box`).toEqual([]);
            }
            await maws.page.screenshot({ path: join(OUT, `${name}-${size}-${theme}.png`), scale: 'css', animations: 'disabled' });
          }
        }
        await resize(maws, 1440, 900);
      }
    } finally {
      await maws.cleanup();
    }
  } finally {
    scene.stop();
  }
});

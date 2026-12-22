// Pictures of the attention sidebar and the Projects page over invented work (support/attention-profile.ts), in both
// themes, at the usual size and at 900px wide. On a Mac:
//   scripts/e2e-build.sh plain
//   ATTENTION_OUT=/absolute/empty/folder ATTENTION_SET=dense pnpm exec playwright test -c playwright.attention.config.ts
// ATTENTION_ONLY names scenes to take, comma-separated. The profile, the engine config home and the home are scratch.
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { addProjects, seedAttentionProfile, type AttentionProfile } from './support/attention-profile';
import { invoke, value } from './support/c7-replay';
import { clickRevealed } from './support/hover';
import { launchMaws, type MawsLaunch } from './support/launch';
import { clearToasts } from './support/maws-tools';
import { listHeading, openProject, showView, sidebarOf } from './support/sidebar';

const OUT = process.env.ATTENTION_OUT ?? '';
const SET = process.env.ATTENTION_SET === 'dense' ? 'dense' : 'mockup';
const ONLY = process.env.ATTENTION_ONLY?.split(',') ?? null;
const PATH = '/usr/bin:/bin:/usr/sbin:/sbin';

/** Each scene is drawn once, then photographed at every size and theme. */
const SCENES: Record<string, (page: Page) => Promise<void>> = {
  attention: async () => {},
  // The sidebar's own
  'sidebar-open': async (page) => {
    await leaveSidebar(page);
    for (const list of ['Working', 'Snoozed', 'Completed'] as const) await openList(page, listHeading(page, list));
    await openList(page, sidebarOf(page).getByRole('treeitem', { name: /^Quiet for 3 days, / }));
    await leaveSidebar(page);
  },
  'sidebar-foot': async (page) => {
    await sidebarOf(page).getByTestId('sidebar-tree').evaluate((node) => { node.scrollTop = node.scrollHeight; });
  },
  'sidebar-hover': async (page) => {
    await sidebarOf(page).getByTestId('sidebar-tree').evaluate((node) => { node.scrollTop = 0; });
    await sidebarOf(page).locator('[data-kind="session"]').nth(1).hover();
    await expect(page.locator('[data-hover-card]').first()).toBeVisible();
  },
  'sidebar-menu': async (page) => {
    await sidebarOf(page).locator('[data-kind="session"]').nth(1).click({ button: 'right' });
    await expect(page.getByRole('menu').first()).toBeVisible();
  },
  'sidebar-snooze': async (page) => {
    await page.keyboard.press('Escape');
    await leaveSidebar(page);
    const row = sidebarOf(page).locator('[data-kind="session"]').nth(1);
    await clickRevealed(row, row.getByRole('button', { name: /^Snooze/ }));
    await expect(page.getByRole('dialog', { name: /^Snooze / })).toBeVisible();
  },
  'sidebar-drop': async (page) => {
    await page.keyboard.press('Escape');
    await leaveSidebar(page);
    const row = (await sidebarOf(page).locator('[data-kind="session"]').nth(1).boundingBox())!;
    const heading = (await listHeading(page, 'Snoozed').boundingBox())!;
    await page.mouse.move(row.x + 60, row.y + row.height / 2);
    await page.mouse.down();
    await page.mouse.move(row.x + 72, row.y + row.height / 2, { steps: 4 });
    // The system's drag answers a move now and then, so it is moved about over the heading until that says so
    await expect(async () => {
      await page.mouse.move(heading.x + 60, heading.y + heading.height / 2, { steps: 6 });
      await page.mouse.move(heading.x + 90, heading.y + heading.height / 2, { steps: 6 });
      await expect(listHeading(page, 'Snoozed')).toHaveAttribute('data-drop', 'true', { timeout: 500 });
    }).toPass({ timeout: 15_000 });
  },
  'sidebar-projects': async (page) => {
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await showView(page, 'Projects');
    await leaveSidebar(page);
  },
  'sidebar-project': async (page) => {
    await openProject(page, 'orchard');
    for (const list of ['snoozed', 'completed']) await openList(page, sidebarOf(page).locator(`[data-tree-id="fold:${list}"]`));
    await leaveSidebar(page);
  },
  'sidebar-search': async (page) => {
    await sidebarOf(page).getByRole('searchbox').fill('re');
    await leaveSidebar(page);
  },
};

const leaveSidebar = (page: Page) => page.mouse.move(700, 600);
async function openList(page: Page, heading: Locator): Promise<void> {
  if ((await heading.count()) > 0 && (await heading.getAttribute('aria-expanded')) !== 'true') await heading.click();
}

async function resize(maws: MawsLaunch, width: number, height: number) {
  await maws.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size.width, size.height), { width, height });
  await maws.page.waitForFunction((want) => Math.abs(window.innerWidth - want) < 2, width);
}
async function photograph(maws: MawsLaunch, scene: string) {
  for (const [size, width, height] of [['wide', 1440, 900], ['narrow', 900, 720]] as const) {
    await resize(maws, width, height);
    for (const theme of ['light', 'dark'] as const) {
      value(await invoke(maws.page, 'settings.set', { theme }));
      await maws.page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      await maws.page.screenshot({ path: join(OUT, `${SET}-${scene}-${size}-${theme}.png`), scale: 'css', animations: 'disabled' });
    }
  }
  await resize(maws, 1440, 900);
  value(await invoke(maws.page, 'settings.set', { theme: 'light' }));
}

test(`attention: ${SET}`, async () => {
  if (!isAbsolute(OUT)) throw new Error('Use an absolute ATTENTION_OUT');
  mkdirSync(OUT, { recursive: true });
  const root = mkdtempSync('/private/tmp/maws-attention-');
  const home = join(root, 'home');
  mkdirSync(home);
  let profile: AttentionProfile | undefined;
  try {
    const maws = await launchMaws({
      env: { HOME: home, PATH, MAWS_MACHINE_NAME: 'workbench', MAWS_SESSION_SOURCE: 'index', MAWS_HARNESS: '0', MAWS_ENGINE_REPLAY: '1', MAWS_E2E_FOREGROUND: '0' },
      prepare: ({ shellHome, claudeConfigDir }) => {
        for (const file of ['.zshrc', '.bash_profile']) appendFileSync(join(shellHome, file), `export PATH='${PATH}'\n`);
        profile = seedAttentionProfile({ home, config: claudeConfigDir, set: SET });
      },
    });
    try {
      await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFocusable(false));
      await expect.poll(async () => value(await invoke(maws.page, 'session.list', {})).sessions.length, { timeout: 60_000 }).toBe(profile!.ids.size);
      await addProjects(maws.page, profile!);
      await expect.poll(async () => value(await invoke(maws.page, 'triage.list', undefined)).entries.length, { timeout: 30_000, message: 'the hand-over files are applied' }).toBeGreaterThan(0);
      await clearToasts(maws.page);
      for (const [name, draw] of Object.entries(SCENES)) {
        if (ONLY !== null && !ONLY.includes(name)) continue;
        await draw(maws.page);
        await photograph(maws, name);
      }
    } finally {
      await maws.cleanup();
    }
  } finally {
    profile?.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

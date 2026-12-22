// Pictures of the attention sidebar and the Projects page over invented work (support/attention-profile.ts), in both
// themes, at the usual size and at 900px wide. On a Mac:
//   scripts/e2e-build.sh plain
//   ATTENTION_OUT=/absolute/empty/folder ATTENTION_SET=dense pnpm exec playwright test -c playwright.attention.config.ts
// ATTENTION_ONLY names scenes to take, comma-separated. The profile, the engine config home and the home are scratch.
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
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
    for (const list of ['Working', 'Snoozed', 'Completed'] as const) await openFold(listHeading(page, list));
    await openFold(sidebarOf(page).getByRole('treeitem', { name: /^Quiet for 3 days, / }));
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
  'sidebar-search': async (page) => {
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await sidebarOf(page).getByRole('searchbox').fill('re');
    await leaveSidebar(page);
  },
  'sidebar-projects': async (page) => {
    await showView(page, 'Projects'); // which clears the search
    await leaveSidebar(page);
  },
  'sidebar-project': async (page) => {
    await openProject(page, 'orchard');
    for (const list of ['snoozed', 'completed']) await openFold(sidebarOf(page).locator(`[data-tree-id="fold:${list}"]`));
    await leaveSidebar(page);
  },
  // the setting that puts /complete and /snooze in the person's terminals, off
  'settings-terminal': async (page) => {
    await sidebarOf(page).getByRole('button', { name: 'Workspace settings', exact: true }).click();
    const row = page.locator('[data-settings-row="sessions.terminalActs"]');
    await row.scrollIntoViewIfNeeded();
    await expect(row.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  },
  // the Projects page and one project's list
  'projects-grid': (page) => openGrid(page),
  'projects-select': async (page) => {
    await openGrid(page);
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    for (const name of ['studio', 'journal']) await page.getByRole('checkbox', { name: new RegExp(`^${name},`) }).click();
    await away(page);
  },
  'projects-remove': async (page) => {
    await openGrid(page);
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    for (const name of ['studio', 'journal']) await page.getByRole('checkbox', { name: new RegExp(`^${name},`) }).click();
    await page.getByRole('button', { name: 'Remove from MAWS', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  },
  'projects-left-out': async (page) => {
    if (await page.getByRole('dialog').count()) await page.keyboard.press('Escape');
    await openGrid(page);
    const show = page.getByRole('button', { name: 'Show: Scratch projects' });
    if (await show.count()) await show.click();
    await away(page);
  },
  'projects-card-menu': async (page) => {
    await openGrid(page);
    await page.getByRole('button', { name: 'More: orchard' }).click();
    await expect(page.getByRole('menu')).toBeVisible();
  },
  'projects-row-pointed': async (page) => {
    if (await page.getByRole('menu').count()) await page.keyboard.press('Escape');
    await openList(page);
    await page.getByRole('grid', { name: 'Needs attention' }).getByRole('row').first().hover();
  },
  'projects-list': (page) => openList(page),
  'projects-list-open': async (page) => {
    await openList(page);
    for (const name of [/^Quiet for 3 days/, /^Snoozed/]) {
      const fold = page.locator('[data-project-list]').getByRole('button', { name });
      if ((await fold.count()) > 0 && (await fold.getAttribute('aria-expanded')) === 'false') await fold.click();
    }
    await away(page);
  },
  'projects-status-asks': (page) => look(page, 0),
  'projects-status-wrote': (page) => look(page, 1),
  'projects-status-runs': async (page) => {
    await openList(page);
    await page.getByRole('grid', { name: 'Working' }).getByRole('row').first().click();
    await away(page);
  },
  // a row on its way to Snoozed, in a list with none
  'projects-drop': async (page) => {
    await openList(page, 'canvas');
    const row = (await page.getByRole('grid', { name: 'Working' }).getByRole('row').first().boundingBox())!;
    await page.mouse.move(row.x + 60, row.y + row.height / 2);
    await page.mouse.down();
    await page.mouse.move(row.x + 72, row.y + row.height / 2, { steps: 4 });
    const heading = page.locator('[data-project-list]').getByRole('button', { name: /^Snoozed/ });
    await expect(async () => {
      const at = (await heading.boundingBox())!;
      await page.mouse.move(at.x + 60, at.y + at.height / 2, { steps: 6 });
      await page.mouse.move(at.x + 90, at.y + at.height / 2, { steps: 6 });
      await expect(heading).toHaveAttribute('data-drop', 'true', { timeout: 500 });
    }).toPass({ timeout: 15_000 });
  },
  // the first wait of a project comes while the pointer is in its list: no row moves, and the corner says so
  'projects-new': async (page) => {
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await openList(page, 'canvas');
    await page.getByRole('grid', { name: 'Working' }).getByRole('row').first().hover();
    failNow('Snap to grid while dragging several shapes that do not share an edge');
    await expect(page.getByText('1 new', { exact: true })).toBeVisible({ timeout: 20_000 });
  },
};
const DENSE_ONLY = new Set(['projects-drop', 'projects-new']); // of a project the other set does not have
let failNow: (title: string) => void = () => {};
async function openGrid(page: Page) {
  if (await page.getByRole('dialog').count()) await page.keyboard.press('Escape');
  await page.getByRole('navigation', { name: 'App destinations' }).getByRole('button', { name: 'Projects', exact: true }).click();
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
  if (await cancel.count()) await cancel.click();
  await expect(page.locator('[data-project-card]').first()).toBeVisible();
  await away(page);
}
async function openList(page: Page, project = 'orchard') {
  await openGrid(page);
  await page.getByRole('button', { name: new RegExp(`^${project},`) }).click();
  await expect(page.locator('[data-project-list]')).toBeVisible();
  await away(page);
}
async function look(page: Page, at: number) {
  await openList(page);
  await page.getByRole('grid', { name: 'Needs attention' }).getByRole('row').nth(at).click();
  await expect(page.locator('[data-session-status]')).toBeVisible();
  if (at === 1) await expect(page.locator('[data-session-status] [data-unread]'), 'its message, whole').toBeVisible();
  await away(page);
}
/** The pointer over nothing, so no row is drawn pointed at. */
const away = (page: Page) => page.mouse.move(720, 20);

const leaveSidebar = (page: Page) => page.mouse.move(700, 600);
async function openFold(heading: Locator): Promise<void> {
  if ((await heading.count()) > 0 && (await heading.getAttribute('aria-expanded')) !== 'true') await heading.click();
}

async function resize(maws: MawsLaunch, width: number, height: number) {
  await maws.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size.width, size.height), { width, height });
  await maws.page.waitForFunction((want) => Math.abs(window.innerWidth - want) < 2, width);
}
// what a scene keeps the pointer on. A resize takes it off, and so does the desktop's own pointer (support/hover.ts), so
// it is put there before each picture and the picture is taken again if it was gone by the end of it
const POINTED: Record<string, { row(page: Page): Locator; card: boolean }> = {
  'sidebar-hover': { row: (page) => sidebarOf(page).locator('[data-kind="session"]').nth(1), card: true },
  'projects-row-pointed': { row: (page) => page.getByRole('grid', { name: 'Needs attention' }).getByRole('row').first(), card: false },
};
async function shoot(page: Page, scene: string, path: string) {
  const settled = () => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const pointed = POINTED[scene];
  if (pointed === undefined) {
    await settled();
    await page.screenshot({ path, scale: 'css', animations: 'disabled' });
    return;
  }
  const acts = pointed.row(page).locator('[data-row-acts]');
  await expect(async () => {
    await away(page);
    await pointed.row(page).hover();
    if (pointed.card) await expect(page.locator('[data-hover-card]').first()).toBeVisible({ timeout: 3_000 });
    await settled();
    await page.screenshot({ path, scale: 'css', animations: 'disabled' });
    await expect(acts).toBeVisible({ timeout: 200 });
  }).toPass({ timeout: 60_000 });
}
async function photograph(maws: MawsLaunch, scene: string) {
  for (const [size, width, height] of [['wide', 1440, 900], ['narrow', 900, 720]] as const) {
    await resize(maws, width, height);
    for (const theme of ['light', 'dark'] as const) {
      value(await invoke(maws.page, 'settings.set', { theme }));
      if (scene === 'projects-left-out') await maws.page.locator('[data-projects-scroll]').evaluate((element) => element.scrollTo(0, element.scrollHeight)); // the end of the page, at each size
      await shoot(maws.page, scene, join(OUT, `${SET}-${scene}-${size}-${theme}.png`));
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
        failNow = (title) => {
          const id = profile!.ids.get(title)!;
          const folders = join(claudeConfigDir, 'projects');
          const file = readdirSync(folders).map((name) => join(folders, name, `${id}.jsonl`)).find((path) => existsSync(path))!;
          const at = new Date().toISOString();
          const row = { parentUuid: null, uuid: randomUUID(), timestamp: at, isSidechain: false, sessionId: id, cwd: profile!.directories.find((path) => path.endsWith('canvas')), version: '2.1.337', entrypoint: 'cli', type: 'assistant', isApiErrorMessage: true, error: 'server_error', message: { id: 'msg_failed', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'API Error: 529 Overloaded' }], stop_reason: 'stop_sequence' } };
          appendFileSync(file, `${JSON.stringify(row)}\n`);
        };
      },
    });
    try {
      await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFocusable(false));
      await expect.poll(async () => value(await invoke(maws.page, 'session.list', {})).sessions.length, { timeout: 60_000 }).toBe(profile!.ids.size);
      await addProjects(maws.page, profile!);
      await expect.poll(async () => value(await invoke(maws.page, 'triage.list', undefined)).entries.length, { timeout: 30_000, message: 'the hand-over files are applied' }).toBeGreaterThan(0);
      await clearToasts(maws.page);
      for (const [name, draw] of Object.entries(SCENES)) {
        if ((ONLY !== null && !ONLY.includes(name)) || (SET !== 'dense' && DENSE_ONLY.has(name))) continue;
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

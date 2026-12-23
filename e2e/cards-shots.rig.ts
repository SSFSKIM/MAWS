// Pictures of the right sidebar's cards over an invented project (support/cards-scene.ts), in both themes, to judge beside
// the approved picture (mockups/right-panel.html): each scene as the whole window at 1440 by 900 (`-window`) and as the
// right sidebar alone at twice its size (`-side`; `-side-end` is the same list at its end, where it scrolls). On a Mac:
//   scripts/e2e-build.sh plain
//   CARDS_OUT=/absolute/empty/folder pnpm exec playwright test -c playwright.cards.config.ts
// CARDS_ONLY names scenes to take, comma-separated. A scene that cannot be drawn fails the run at its end, after the rest
// are taken, and leaves a picture of where it stood (`-stuck`).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { isolatedGitEnv } from '../test/support/git-env';
import { addressOf } from '../src/shared/machine/address';
import { REMOTE_ACT_PENDING_MS } from '../src/shared/machine/remote-pending';
import { invoke, value } from './support/c7-replay';
import { cardsScene, FINISHED, GONE, NEEDS, QUIET, WORKING, type CardsScene } from './support/cards-scene';
import { turnEndRecords } from './support/lane-a';
import type { PlaneRow } from './support/fake-sminos';
import { launchMaws, type MawsLaunch } from './support/launch';
import { clearToasts } from './support/maws-tools';
import { startRemoteScene, type RemoteScene } from './support/remote-scene';
import { openSurface, sessionCards, sideColumn, surfaceRow, unfoldSessionCard } from './support/shell';
import { openFolds, projectLine, showProjectList, showView, sidebarRow } from './support/sidebar';
import { seedTranscript } from './support/side-replay';

const OUT = process.env.CARDS_OUT ?? '';
const ONLY = process.env.CARDS_ONLY?.split(',') ?? null;
const wanted = (name: string) => ONLY === null || ONLY.includes(name);

const cards = (page: Page) => page.getByRole('group', { name: 'Session cards', exact: true }).filter({ visible: true });
const card = (page: Page, name: string) => cards(page).getByRole('region', { name, exact: true });
const away = async (page: Page) => {
  await page.mouse.move(120, 720); // the sidebar's empty foot, over nothing
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};
async function show(page: Page, title: string) {
  await (await sidebarRow(page, title)).click();
  await showView(page, 'Attention');
  await away(page);
}
async function open(page: Page, name: 'Environment' | 'Context', opened: boolean) {
  await unfoldSessionCard(page, name);
  if (!opened) await cards(page).getByRole('button', { name: new RegExp(`^${name}(?:\\s|$)`) }).first().click();
}

const SCENES: { name: string; width?: number; draw(page: Page, scene: CardsScene): Promise<void> }[] = [
  {
    // GitHub has answered nothing since the app started, so the card has nothing to go on
    name: 'states-could-not-read',
    draw: async (page, scene) => {
      await show(page, QUIET);
      await expect(card(page, 'Pull requests')).toContainText('They could not be read', { timeout: 60_000 });
      scene.offline(false);
    },
  },
  {
    name: 'working',
    draw: async (page) => {
      await show(page, WORKING);
      await expect(card(page, 'Agents')).toContainText('Review the parser');
      await expect(card(page, 'Made')).toContainText('Import timing, before and after');
      await expect(card(page, 'Pull requests')).toContainText('checks running', { ignoreCase: true });
      await card(page, 'Background').getByRole('button', { name: /^npm test --watch/ }).click();
      await expect(card(page, 'Background').locator('[data-part="output"]')).toContainText('closes on stop');
    },
  },
  {
    name: 'working-open',
    draw: async (page) => {
      await show(page, WORKING);
      const all = card(page, 'Agents').getByRole('button', { name: 'Open every branch' });
      if (await all.count()) await all.click();
      await open(page, 'Environment', true);
      await open(page, 'Context', true);
    },
  },
  {
    name: 'needs-you',
    draw: async (page) => {
      await show(page, NEEDS);
      await open(page, 'Environment', false);
      await open(page, 'Context', false);
      await expect(cards(page).getByRole('button', { name: /^Allow/ })).toBeVisible();
      await expect(cards(page).locator('button', { hasText: /^Review/ }).first()).toBeVisible(); // the pointer's alone: a reader has the line above it
      await expect(cards(page)).toContainText('Approve the release in the store');
    },
  },
  {
    name: 'finished-failed',
    draw: async (page) => {
      await show(page, FINISHED);
      await expect(card(page, 'Now').locator('[data-part="failures"]')).toBeVisible({ timeout: 30_000 });
      await expect(card(page, 'Background')).toContainText('npm run bundle-size');
      await expect(cards(page)).toContainText('Renew the signing certificate');
      await expect(card(page, 'Pull requests')).toContainText('#221');
    },
  },
  {
    name: 'finished-failed-output',
    draw: async (page) => {
      await card(page, 'Background').getByRole('button', { name: /^npm run bundle-size/ }).click();
      await expect(card(page, 'Background').locator('[data-part="output"]')).toContainText('over the 800 kB limit');
    },
  },
  {
    name: 'beside',
    draw: async (page) => {
      await show(page, WORKING);
      await cards(page).getByRole('button', { name: /^Step 4 of 9: Keeping/ }).click();
      await expect(sideColumn(page)).toBeVisible();
      await expect(sessionCards(page)).toBeVisible();
    },
  },
  {
    name: 'line',
    draw: async (page) => {
      await show(page, WORKING);
      await cards(page).getByRole('button', { name: /^#214 / }).click();
      await expect(page.getByRole('region', { name: /^Pull request / }).getByRole('heading', { name: 'Keep rows with an empty date' })).toBeVisible();
      await expect(page.locator('[data-cards-line]')).toBeVisible();
    },
  },
  {
    name: 'over',
    draw: async (page) => {
      await page.locator('[data-cards-line]').click();
      await expect(page.locator('[data-cards-over]')).toBeVisible();
      await expect(card(page, 'Agents')).toBeVisible();
    },
  },
  {
    name: 'narrow',
    width: 900,
    draw: async (page) => {
      await hideTabs(page);
      await openCards(page);
    },
  },
  {
    name: 'narrow-tab',
    width: 900,
    draw: async (page) => {
      await page.keyboard.press('Escape');
      await openSurface(page, 'Files');
    },
  },
  {
    name: 'states-as-of',
    draw: async (page, scene) => {
      await hideTabs(page);
      scene.offline(true);
      await show(page, QUIET);
      await expect(card(page, 'Pull requests')).toContainText('GitHub could not be reached', { timeout: 60_000 });
    },
  },
  {
    name: 'states-folder-gone',
    draw: async (page, scene) => {
      scene.offline(false);
      await show(page, GONE);
      await show(page, QUIET);
      scene.vanish();
      await show(page, GONE);
      await open(page, 'Environment', true);
      await expect(card(page, 'Environment').getByTestId('card-gone')).toBeVisible({ timeout: 60_000 });
    },
  },
  {
    name: 'states-folder-gone-files',
    draw: async (page) => {
      await openSurface(page, 'Files');
    },
  },
];

async function hideTabs(page: Page) {
  await page.keyboard.press('Escape');
  if (await sideColumn(page).count()) await sideColumn(page).getByRole('button', { name: 'Hide side column', exact: true }).first().click();
  await expect(sideColumn(page)).toHaveCount(0);
}
async function openCards(page: Page) {
  const icon = page.locator('[data-cards-icon]').getByRole('button');
  if (await icon.count()) await icon.click();
  else {
    await surfaceRow(page).getByRole('button', { name: 'More surfaces', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Session cards/ }).click();
  }
  await expect(cards(page)).toBeVisible();
}

async function resize(maws: MawsLaunch, width: number, height: number) {
  await maws.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size.width, size.height), { width, height });
  await maws.page.waitForFunction((want) => Math.abs(window.innerWidth - want) < 2, width);
}
const drawn = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

// The right sidebar in whatever form it stands: its cards, its tab, and the cards laid over one.
const SIDE = '[data-region="panel"]:not([inert]), aside[data-region="cards"], [data-cards-over]';
async function sideOf(page: Page) {
  return page.evaluate((selector) => {
    const boxes = Array.from(document.querySelectorAll(selector)).map((one) => one.getBoundingClientRect()).filter((box) => box.width > 40 && box.height > 40 && box.left < window.innerWidth);
    const left = Math.max(0, Math.floor(Math.min(window.innerWidth - 296, ...boxes.map((box) => box.left)) - 8));
    return { x: left, y: 0, width: window.innerWidth - left, height: window.innerHeight };
  }, SIDE);
}

async function picture(maws: MawsLaunch, name: string) {
  const { page } = maws;
  for (const theme of ['light', 'dark'] as const) {
    value(await invoke(page, 'settings.set', { theme }));
    await expect(page.locator('html')).toHaveCSS('color-scheme', theme);
    await page.waitForTimeout(400);
    await drawn(page);
    const list = cards(page);
    if (await list.count()) await list.first().evaluate((one) => one.scrollTo({ top: 0 }));
    await drawn(page);
    const scrolls = (await list.count()) > 0 && await list.first().evaluate((one) => one.scrollHeight > one.clientHeight + 4);
    await page.screenshot({ path: join(OUT, `${name}-${theme}-window.png`), scale: 'css', animations: 'disabled' });
    const clip = await sideOf(page);
    await twice(page, `${name}-${theme}-side`, clip);
    if (!scrolls) continue;
    await list.first().evaluate((one) => one.scrollTo({ top: one.scrollHeight }));
    await drawn(page);
    await twice(page, `${name}-${theme}-side-end`, clip);
    await list.first().evaluate((one) => one.scrollTo({ top: 0 }));
  }
}

// A hosted Mac's display has one pixel to a point, so the page itself is asked to draw this part at two.
async function twice(page: Page, name: string, clip: { x: number; y: number; width: number; height: number }) {
  const session = await page.context().newCDPSession(page);
  try {
    const scale = 2 / (await page.evaluate(() => window.devicePixelRatio));
    const { data } = await session.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale } });
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
  } finally {
    await session.detach();
  }
}

test.beforeAll(() => {
  if (!isAbsolute(OUT)) throw new Error('Use an absolute CARDS_OUT');
  mkdirSync(OUT, { recursive: true });
});

test('the cards of a session, pictured', async () => {
  const scene = cardsScene();
  const failed: string[] = [];
  try {
    const maws = await launchMaws({ env: { ...scene.env, MAWS_E2E_FOREGROUND: '0' }, prepare: scene.prepare, appKitDefaults: { AppleShowScrollBars: 'WhenScrolling' } });
    const { page } = maws;
    try {
      await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFocusable(false));
      await resize(maws, 1440, 900);
      scene.offline(true);
      try {
        await scene.open(page);
      } catch (error) {
        await page.screenshot({ path: join(OUT, 'open-stuck.png'), scale: 'css' });
        throw error;
      }
      for (const { name, width = 1440, draw } of SCENES) {
        if (!wanted(name)) continue;
        try {
          await resize(maws, width, 900);
          await draw(page, scene);
          await clearToasts(page);
          await away(page);
          await picture(maws, name);
        } catch (error) {
          failed.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
          console.log(`[cards] ${failed.at(-1)}`);
          await page.screenshot({ path: join(OUT, `${name}-stuck.png`), scale: 'css' }).catch(() => undefined);
        }
      }
    } finally {
      await maws.cleanup();
    }
  } finally {
    scene.stop();
  }
  expect(failed, 'every scene is drawn').toEqual([]);
});

// Another machine away: a terminal's session on B, its cards and its Files read there, then B stopped and past the minute
// in which a link that dropped may still come back (support/remote-scene.ts; e2e/remote.spec.ts has the journeys).
const PROJECT = 'e2e-cards-project';
const FAR = { engine: 'b0c0d0e0-0000-4000-8000-0000000000f1', title: 'Check the nightly import', launch: 'L-cards-1' };

test('the cards of a session on a machine that is away, pictured', async () => {
  test.skip(!wanted('states-machine-away'), 'not asked for');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-cards-far-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-cards-a-'));
  let scene: RemoteScene | null = null;
  let a: MawsLaunch | null = null;
  try {
    const checkout = join(root, 'acme');
    mkdirSync(checkout);
    const git = (...args: string[]) => execFileSync('/usr/bin/git', ['-c', 'user.name=MAWS e2e', '-c', 'user.email=e2e@example.invalid', ...args], { cwd: checkout, env: isolatedGitEnv(), stdio: 'ignore' });
    git('init', '-q', '-b', 'feature/import');
    writeFileSync(join(checkout, 'parse-rows.ts'), 'export const parseRows = 1;\n');
    git('add', '.');
    git('commit', '-q', '-m', 'Start');
    const line = (n: number, type: 'user' | 'assistant', text: string) => ({
      parentUuid: n === 1 ? null : `c1c1c1c1-0000-4000-8000-${String(n - 1).padStart(12, '0')}`, isSidechain: false, type, uuid: `c1c1c1c1-0000-4000-8000-${String(n).padStart(12, '0')}`, timestamp: new Date(Date.now() - (20 - n) * 60_000).toISOString(), sessionId: FAR.engine, cwd: checkout, version: '2.1.337',
      message: type === 'user' ? { role: 'user', content: text } : { id: `msg_far${n}`, role: 'assistant', model: 'claude-opus-5-5', type: 'message', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 2, cache_creation_input_tokens: 4_000, cache_read_input_tokens: 118_000, output_tokens: 24 } },
    });
    const rows = [line(1, 'user', 'Did last night’s import keep every row?'), line(2, 'assistant', 'It did: 48,000 rows in, 48,000 out.')];
    const said = [...rows, ...turnEndRecords(FAR.engine, checkout, rows[1]!.uuid, rows[1]!.timestamp)] as PlaneRow[];
    scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, b: { prepare: ({ claudeConfigDir }) => void seedTranscript(claudeConfigDir, checkout, FAR.engine, said) } });
    const plane = scene.sminos.laneA(PROJECT, { engine: FAR.engine, title: FAR.title, cwd: checkout, owners: [scene.member], launch: FAR.launch, main: said, agents: {}, subagents: [] });
    a = await launchMaws({ userData: aUserData, appKitDefaults: { AppleShowScrollBars: 'WhenScrolling' }, env: { MAWS_DEV_ORG: scene.devOrgDir(false), MAWS_MACHINE_NAME: 'workbench', MAWS_E2E_FOREGROUND: '0' } });
    const { page } = a;
    const { ref } = scene.b;
    const state = async () => value(await invoke(page, 'machines.list', undefined)).machines.find((one) => one.ref === ref)?.state ?? null;
    await maximal(a);
    await expect.poll(state, { timeout: 60_000 }).toBe('up');
    await showProjectList(page);
    const machine = page.locator(`[data-region="sidebar"] [data-kind="project"][data-tree-id="p:machine:${ref}"]`);
    await expect(machine).toBeVisible({ timeout: 60_000 });
    const row = machine.locator(`[role="treeitem"][data-tree-id="s:${addressOf(ref, FAR.engine)}"]`);
    await expect(async () => {
      if ((await machine.getAttribute('aria-expanded')) !== 'true') await projectLine(machine).click();
      await openFolds(page, machine);
      await row.click({ timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.locator('[data-region="main"]').getByText('48,000 out').first()).toBeVisible({ timeout: 60_000 });
    await expect(cards(page)).toContainText('feature/import', { timeout: 60_000 });
    plane.presence({ status: 'idle' }); // its turn is over
    await expect(card(page, 'Now')).toContainText('Finished', { timeout: 30_000 }).catch(() => undefined);
    await away(page);
    await picture(a, 'other-machine');
    await scene.b.stop();
    await expect.poll(state, { timeout: 60_000 }).toBe('down');
    await expect(cards(page)).toContainText(/offline/i, { timeout: REMOTE_ACT_PENDING_MS + 30_000 });
    await clearToasts(page);
    await picture(a, 'states-machine-away');
    await openSurface(page, 'Files');
    await expect(sideColumn(page)).toContainText(/offline/i, { timeout: 30_000 });
    await away(page);
    await picture(a, 'states-machine-away-files');
  } catch (error) {
    await a?.page.screenshot({ path: join(OUT, 'states-machine-away-stuck.png'), scale: 'css' }).catch(() => undefined);
    throw error;
  } finally {
    await a?.cleanup();
    await scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

async function maximal(maws: MawsLaunch) {
  await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFocusable(false));
  await resize(maws, 1440, 900);
}

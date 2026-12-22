// Tabs that belong to a session, end to end (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Acceptance),
// collected by the bare `pnpm e2e` (`e2e:default`, the product build): a running terminal and a web page move between the
// right sidebar and the main space and run on; each session shows its own tabs as they were left, after a relaunch too;
// another session is a tab beside the work, its draft its own. `MAWS_SHOTS_DIR` also keeps the pictures there.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { addressed } from './support/address';
import { drag } from './support/drag';
import { launchMaws, type MawsLaunch } from './support/launch';
import { menu } from './support/menu';
import { openSurface, mainTabById, mainTabs, sideColumn, sideTabNames, surface } from './support/shell';
import { sidebarRow } from './support/sidebar';

const SESSIONS = 'stub:test/fixtures/panel/harness-sessions.json'; // two synthetic sessions, their folders below
const FOLDERS = ['/tmp/maws-harness/a', '/tmp/maws-harness/b'];

let launch: MawsLaunch | null = null;
let userData: string | null = null;

test.beforeEach(() => {
  for (const folder of FOLDERS) mkdirSync(folder, { recursive: true });
  userData = mkdtempSync(join(tmpdir(), 'maws-e2e-session-tabs-'));
});
test.afterEach(async () => {
  await launch?.cleanup();
  launch = null;
  if (userData) rmSync(userData, { recursive: true, force: true });
  userData = null;
});

async function start(size: readonly [number, number] | null = [1440, 860]): Promise<Page> {
  launch = await launchMaws({ userData: userData!, env: { MAWS_HARNESS: '0', MAWS_SESSION_SOURCE: SESSIONS } });
  if (size !== null) await resize(size);
  return launch.page;
}
async function resize([width, height]: readonly [number, number]): Promise<void> {
  await launch!.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows().find((win) => !win.isDestroyed())!.setContentSize(w, h), [width, height] as const);
  await launch!.page.waitForFunction(([w, h]) => window.innerWidth === w && window.innerHeight === h, [width, height] as const);
}

const main = (page: Page) => page.locator('[data-region="main"]');
const side = (page: Page) => page.locator('[data-region="panel"]:not([inert])');
const sideTabById = (page: Page, id: string) => side(page).locator(`[data-tab-id="${id}"]`);
const mainNames = (page: Page) => mainTabs(page).locator('[role="tab"]').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('aria-label') ?? tab.textContent ?? ''));
const go = async (page: Page, title: string, options?: Parameters<Locator['click']>[0]) => (await sidebarRow(page, title)).click(options);
async function choose(page: Page, tab: Locator, item: string): Promise<void> {
  await tab.click({ button: 'right' });
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

async function shoot(page: Page, name: string): Promise<void> {
  const body = await page.screenshot(process.env.MAWS_SHOTS_DIR ? { path: join(process.env.MAWS_SHOTS_DIR, `${name}.png`) } : {});
  await test.info().attach(name, { body, contentType: 'image/png' });
}
async function shootThemes(page: Page, name: string): Promise<void> {
  for (const size of [[1440, 860], [900, 760]] as const) {
    await resize(size);
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
      await shoot(page, `${name}-${size[0]}-${theme}`);
    }
  }
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  await resize([1440, 860]);
}

interface Pty { label: string; appSessionId: string; pid: number; alive: boolean; offset: number }
const shellsOf = (page: Page, session: string) =>
  page.evaluate(async (id) => {
    const result = await window.maws.invoke('pty.list', undefined);
    return ((result.ok ? result.value.ptys : []) as unknown as Pty[]).filter((pty) => pty.appSessionId === id && pty.alive);
  }, session);
const shellOf = async (page: Page, session: string): Promise<Pty> => {
  const shells = await shellsOf(page, session);
  expect(shells, `one shell for ${session}`).toHaveLength(1);
  return shells[0]!;
};

/** A terminal beside the shown session's chat, a counter running in it; its tab's id. */
async function countingTerminal(page: Page, session: string): Promise<string> {
  await openSurface(page, 'Terminal');
  await expect.poll(async () => (await shellsOf(page, session)).length, { timeout: 20_000, message: `a shell for ${session}` }).toBe(1);
  await side(page).locator('.xterm').click();
  await page.keyboard.type('n=0; while :; do n=$((n+1)); echo tick-$n; sleep 0.1; done');
  await page.keyboard.press('Enter');
  const { label, offset } = await shellOf(page, session);
  await expect.poll(async () => (await shellOf(page, session)).offset, { message: 'the counter runs' }).toBeGreaterThan(offset + 200);
  return label;
}

// One view for as long as the page holds it: a mark on its element is gone once it is mounted again.
const mark = (screen: Locator) => screen.evaluate((element) => void ((element as HTMLElement & { marked?: true }).marked = true));
const marked = (screen: Locator) => screen.evaluate((element) => (element as HTMLElement & { marked?: true }).marked === true);

test('a running terminal goes to the main space and back, by drag and by menu, and never stops', async () => {
  test.setTimeout(150_000);
  const page = await start();
  await go(page, 'Harness A');
  const id = await countingTerminal(page, 'A');
  const { pid } = await shellOf(page, 'A');
  await mark(side(page).locator('.xterm'));
  const runs = async (screen: Locator, where: string) => {
    expect(await marked(screen), `${where}: the same view`).toBe(true);
    const shell = await shellOf(page, 'A');
    expect(shell.pid, `${where}: the same shell`).toBe(pid);
    await expect.poll(async () => (await shellOf(page, 'A')).offset, { message: `${where}: still counting` }).toBeGreaterThan(shell.offset + 50);
  };

  await test.step('right sidebar to main space, by drag onto the tab row', async () => {
    await drag(page, sideTabById(page, id), mainTabs(page).getByRole('tablist', { name: 'Main space tabs' }), undefined, { x: 0.8, y: 0.5 });
    await expect(mainTabById(page, id)).toHaveAttribute('aria-selected', 'true');
    await expect(sideTabById(page, id)).toHaveCount(0);
    await runs(main(page).locator('.xterm'), 'in the main space');
    expect(await mainNames(page)).toEqual([expect.stringContaining('Harness A'), expect.stringContaining('Terminal')]);
  });

  await test.step('another session, and back: it counted on, and the other never showed it', async () => {
    const { offset } = await shellOf(page, 'A');
    await go(page, 'Harness B');
    await expect.poll(() => mainNames(page)).toEqual([expect.stringContaining('Harness B')]);
    await expect(page.locator(`[data-tab-id="${id}"]`), 'no tab of it anywhere').toHaveCount(0);
    await go(page, 'Harness A');
    await expect(mainTabById(page, id), 'in front as it was left').toHaveAttribute('aria-selected', 'true');
    const now = await shellOf(page, 'A');
    expect(now.pid).toBe(pid);
    expect(now.offset).toBeGreaterThan(offset);
    await mark(main(page).locator('.xterm'));
  });

  await test.step('back to the right sidebar, by its menu', async () => {
    await choose(page, mainTabById(page, id), 'Move to right sidebar');
    await expect(sideTabById(page, id)).toBeVisible();
    await expect(mainTabById(page, id)).toHaveCount(0);
    await runs(side(page).locator('.xterm'), 'in the right sidebar');
  });

  await test.step('the closed right sidebar takes a drop at its edge', async () => {
    await choose(page, sideTabById(page, id), 'Move to main space');
    await expect(sideTabById(page, id)).toHaveCount(0);
    await drag(page, mainTabById(page, id), page.getByTestId('side-drop-edge'));
    await expect(sideTabById(page, id)).toBeVisible();
    await runs(side(page).locator('.xterm'), 'after the drop at the edge');
  });
  expect(launch!.consoleErrors(), 'the console stays free of errors').toEqual([]);
});

test('a web page goes between the two places without loading again', async () => {
  test.setTimeout(120_000);
  let loads = 0;
  const server: Server = createServer((request, response) => {
    if (request.url === '/') loads += 1;
    response.setHeader('content-type', 'text/html');
    response.end('<title>A page</title><textarea id="note"></textarea><div style="height:4000px"></div>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  try {
    const page = await start();
    await go(page, 'Harness A');
    await openSurface(page, 'Browser');
    const field = side(page).getByRole('combobox').or(side(page).getByRole('textbox')).first();
    await field.fill(url);
    await field.press('Enter');
    await expect.poll(() => loads).toBe(1);
    const inPage = (script: string): Promise<unknown> =>
      launch!.app.evaluate(async ({ webContents }, [address, code]) => {
        const found = webContents.getAllWebContents().find((contents) => contents.getURL() === address);
        return found === undefined ? null : ((await found.executeJavaScript(code)) as unknown);
      }, [url, script] as const);
    await expect.poll(() => inPage('document.readyState')).toBe('complete');
    await inPage('document.querySelector("#note").value = "typed here"; scrollTo(0, 1200); 1');
    const state = () => inPage('[document.querySelector("#note").value, Math.round(scrollY)]');
    const id = (await sideColumn(page).locator('[data-side-strip] [data-tab-id]').first().getAttribute('data-tab-id'))!;

    await choose(page, sideTabById(page, id), 'Move to main space');
    await expect(mainTabById(page, id)).toHaveAttribute('aria-selected', 'true');
    expect(await state()).toEqual(['typed here', 1200]);
    await choose(page, mainTabById(page, id), 'Move to right sidebar');
    await expect(sideTabById(page, id)).toBeVisible();
    expect(await state()).toEqual(['typed here', 1200]);
    expect(loads, 'loaded once').toBe(1);
  } finally {
    server.close();
  }
});

test('each session keeps its own tabs, as they were left, after a relaunch too', async () => {
  test.setTimeout(240_000);
  let page = await start();
  const seen = async () => ({
    main: await mainNames(page),
    side: (await sideColumn(page).count()) === 0 ? [] : await sideTabNames(page, 'upper'),
    front: await mainTabs(page).locator('[role="tab"][aria-selected="true"]').getAttribute('data-tab-id'),
  });

  // A: chat and terminal in the main space, Files on the right
  await go(page, 'Harness A');
  const terminal = await countingTerminal(page, 'A');
  await openSurface(page, 'Files');
  await choose(page, sideTabById(page, terminal), 'Move to main space');
  const a = await seen();
  expect(a.main).toHaveLength(2);
  expect(a.side).toEqual([expect.stringContaining('Files')]);

  // B: Files in the main space, its chat on the right
  await go(page, 'Harness B');
  await expect.poll(() => mainNames(page), { message: 'a session with no space of its own yet shows its chat alone' }).toEqual([expect.stringContaining('Harness B')]);
  await openSurface(page, 'Files');
  await choose(page, sideColumn(page).locator('[data-side-strip] [data-tab-id]').first(), 'Move to main space');
  await choose(page, mainTabById(page, `session:${await addressed(page, 'B')}`), 'Move to right sidebar');
  const b = await seen();
  expect(b.main).toEqual([expect.stringContaining('Files')]);
  expect(b.side).toEqual([expect.stringContaining('Harness B')]);
  await expect(side(page).getByRole('textbox', { name: 'Message' })).toBeVisible();
  await shootThemes(page, 'chat-on-the-right');

  await test.step('A, B and A again', async () => {
    await go(page, 'Harness A');
    await expect.poll(seen).toEqual(a);
    await shootThemes(page, 'terminal-in-main');
    await go(page, 'Harness B');
    await expect.poll(seen).toEqual(b);
    await go(page, 'Harness A');
    await expect.poll(seen).toEqual(a);
  });

  await test.step('the recent-sessions step goes to the one shown before, and back', async () => {
    await page.keyboard.press('Control+Tab');
    await expect.poll(seen).toEqual(b);
    await page.keyboard.down('Control');
    await page.keyboard.press('Tab');
    const list = page.getByRole('listbox', { name: 'Recent sessions' });
    await expect(list.getByRole('option', { selected: true })).toContainText('Harness A');
    await expect(list).toBeVisible(); // drawn while the key is held
    await shoot(page, 'recent-sessions');
    expect(await seen(), 'nothing changes until the key is let go').toEqual(b);
    await page.keyboard.press('Escape');
    await page.keyboard.up('Control');
    expect(await seen(), 'Escape leaves things as they were').toEqual(b);
    await page.keyboard.press('Control+Tab');
    await expect.poll(seen).toEqual(a);
  });

  await test.step('Back and Forward walk the spaces', async () => {
    await menu(launch!.app, 'go.back');
    await expect.poll(seen).toEqual(b);
    await menu(launch!.app, 'go.forward');
    await expect.poll(seen).toEqual(a);
  });

  await test.step('after a relaunch', async () => {
    await page.waitForTimeout(600); // the layout's write
    await launch!.cleanup();
    page = await start(null);
    await expect.poll(seen, { timeout: 20_000 }).toEqual(a);
    await go(page, 'Harness B');
    await expect.poll(seen).toEqual(b);
  });
});

test('the main space keeps a tab, and the chat stays', async () => {
  test.setTimeout(90_000);
  const page = await start();
  await go(page, 'Harness A');
  const id = `session:${await addressed(page, 'A')}`;
  await mainTabById(page, id).click({ button: 'right' });
  const item = (name: string) => page.getByRole('menuitem', { name, exact: true });
  await expect(item('Move to right sidebar')).toHaveAttribute('aria-disabled', 'true');
  await expect(item('Close')).toHaveAttribute('aria-disabled', 'true');
  await shoot(page, 'chat-alone-menu');
  await page.keyboard.press('Escape');

  await openSurface(page, 'Files');
  await choose(page, mainTabById(page, id), 'Move to right sidebar');
  await expect.poll(() => mainNames(page), { message: 'what was on the right came in its place' }).toEqual([expect.stringContaining('Files')]);
  await expect(sideTabById(page, id)).toBeVisible();
  await choose(page, mainTabs(page).locator('[role="tab"]').first(), 'Close');
  await expect.poll(() => mainNames(page), { message: 'the last tab closed, the chat comes to the main space' }).toEqual([expect.stringContaining('Harness A')]);
});

test('another session is a tab beside the work: its own draft, its own space', async () => {
  test.setTimeout(120_000);
  const page = await start();
  await go(page, 'Harness A');
  await openSurface(page, 'Files');
  const b = await addressed(page, 'B');
  await go(page, 'Harness B', { modifiers: ['Meta'] });
  await expect(mainTabById(page, `session:${b}`)).toHaveAttribute('aria-selected', 'true');
  const header = main(page).locator(`[data-guest-header="${b}"]`);
  await expect(header).toContainText('Harness B');
  expect(await sideTabNames(page, 'upper'), 'the tools are still those of the session shown').toEqual([expect.stringContaining('Files')]);
  await main(page).getByRole('textbox', { name: 'Message' }).click();
  await page.keyboard.type('typed beside the work');
  await shootThemes(page, 'another-session-as-a-tab');

  await header.getByRole('button', { name: 'Go to session' }).click();
  await expect(header, 'its own space has no such line').toHaveCount(0);
  await expect.poll(() => mainNames(page)).toEqual([expect.stringContaining('Harness B')]);
  await expect(main(page).getByRole('textbox', { name: 'Message' })).toContainText('typed beside the work');
  await go(page, 'Harness A');
  await choose(page, mainTabById(page, `session:${b}`), 'Close');
  await expect(mainTabById(page, `session:${b}`)).toHaveCount(0);
  await expect(surface(page, 'files')).toBeVisible();
});

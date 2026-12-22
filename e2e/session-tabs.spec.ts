// Tabs that belong to a session, end to end (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Acceptance),
// collected by the bare `pnpm e2e` (`e2e:default`, the product build): a running terminal and a web page move between the
// right sidebar and the main space and run on; each session shows its own tabs as they were left, after a relaunch too;
// another session is a tab beside the work, its draft its own. `MAWS_SHOTS_DIR` also keeps the pictures there.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

async function start(size: readonly [number, number] | null = [1440, 860], scenario: string | null = null): Promise<Page> {
  const source: Record<string, string> = scenario === null ? { MAWS_SESSION_SOURCE: SESSIONS } : { MAWS_SESSION_SOURCE: `stub:${scenario}`, MAWS_SCENARIO_CLOCK: 'manual' };
  launch = await launchMaws({ userData: userData!, env: { MAWS_HARNESS: '0', ...source } });
  if (size !== null) await resize(size);
  return launch.page;
}
async function resize([width, height]: readonly [number, number]): Promise<void> {
  await launch!.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows().find((win) => !win.isDestroyed())!.setContentSize(w, h), [width, height] as const);
  await launch!.page.waitForFunction(([w, h]) => window.innerWidth === w && window.innerHeight === h, [width, height] as const);
}

interface Fixture { sessions: Array<Record<string, unknown> & { appId: string }>; digests: Array<Record<string, unknown> & { appSessionId: string }>; attention: unknown[]; timeline: unknown[] }
const fixture = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Fixture;
/** The two sessions of the harness, and what `change` makes of them, as a scenario of this test's own; its path. */
function scenarioOf(change: (scenario: Fixture) => void): string {
  const scenario = fixture('test/fixtures/panel/harness-sessions.json');
  change(scenario);
  const path = join(userData!, 'scenario.json');
  writeFileSync(path, JSON.stringify(scenario));
  return path;
}
/** Plays the scenario's timeline up to `at`. */
const advance = (at: number) => launch!.app.evaluate((_electron, ms) => (globalThis as { __maws_scenario?: { advanceTo(ms: number): unknown } }).__maws_scenario!.advanceTo(ms), at);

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
  await expect.poll(async () => (await shellOf(page, session)).offset, { timeout: 20_000, message: 'its prompt' }).toBeGreaterThan(0);
  await side(page).locator('.xterm').click();
  await page.keyboard.type('n=0; while :; do n=$((n+1)); echo tick-$n; sleep 0.1; done');
  await page.keyboard.press('Enter');
  const { label, offset } = await shellOf(page, session);
  await expect.poll(async () => (await shellOf(page, session)).offset, { timeout: 20_000, message: 'the counter runs' }).toBeGreaterThan(offset + 200);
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

test('a terminal shown in every session is one process, in the place it was given', async () => {
  test.setTimeout(120_000);
  const page = await start();
  await go(page, 'Harness A');
  const id = await countingTerminal(page, 'A');
  const { pid } = await shellOf(page, 'A');
  await choose(page, sideTabById(page, id), 'Show in every session');
  await go(page, 'Harness B');
  await expect(sideTabById(page, id), 'on the right, as in A').toBeVisible();
  await choose(page, sideTabById(page, id), 'Move to main space');
  await expect(mainTabById(page, id)).toHaveAttribute('aria-selected', 'true');
  await expect(main(page).locator('.xterm')).toBeVisible();
  await go(page, 'Harness A');
  await expect(mainTabById(page, id), 'in the main space here too').toBeVisible();
  await expect(sideTabById(page, id)).toHaveCount(0);
  await choose(page, mainTabById(page, id), 'Keep only in this session');
  await go(page, 'Harness B');
  await expect(page.locator(`[data-tab-id="${id}"]`)).toHaveCount(0);
  expect((await shellOf(page, 'A')).pid, 'one shell all along').toBe(pid);
});

test('unsaved edits outlive nine other sessions, and the session they were made in', async () => {
  test.setTimeout(180_000);
  const name = 'session-tabs-note.txt';
  writeFileSync(join(FOLDERS[0]!, name), 'as it was saved\n');
  const others = Array.from({ length: 9 }, (_, i) => `Harness ${String(i + 1)}`);
  const page = await start([1440, 860], scenarioOf((scenario) => {
    const [b, digest] = [scenario.sessions.find((one) => one.appId === 'B')!, scenario.digests.find((one) => one.appSessionId === 'B')!];
    others.forEach((title, i) => {
      scenario.sessions.push({ ...b, appId: `C${i}`, engineSessionId: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, title: { text: title, source: 'user' } });
      scenario.digests.push({ ...digest, appSessionId: `C${i}` });
    });
    scenario.timeline = [{ at: 1_000, op: 'removeSession', appSessionId: 'A' }];
  }));
  await go(page, 'Harness A');
  await openSurface(page, 'Files');
  await side(page).locator('[data-files-tree]').getByRole('treeitem', { name, exact: true }).dblclick();
  const viewer = (scope: Locator) => scope.locator(`[data-file-viewer][data-path$="/${name}"] .cm-content`);
  await viewer(side(page)).locator('.cm-line').first().click({ position: { x: 3, y: 4 } });
  await page.keyboard.type('not saved yet, ');
  await expect(viewer(side(page))).toContainText('not saved yet, as it was saved');
  for (const title of others) {
    await go(page, title);
    await expect.poll(() => mainNames(page)).toEqual([expect.stringContaining(title)]);
  }
  await go(page, 'Harness A');
  await expect(viewer(side(page)), 'as it was typed').toContainText('not saved yet, as it was saved');
  await page.keyboard.press('Meta+Z');
  await viewer(side(page)).locator('.cm-line').first().click({ position: { x: 3, y: 4 } });
  await page.keyboard.press('Meta+Z');
  await expect(viewer(side(page)), 'its undo is there too').not.toContainText('not saved yet');
  await page.keyboard.type('kept, ');

  await go(page, others[0]!);
  await advance(1_000);
  await expect(page.locator('[data-region="sidebar"]').getByText('Harness A', { exact: true })).toHaveCount(0);
  await menu(launch!.app, 'go.back'); // to a session shown before; the removed one's space is gone
  expect(await mainNames(page)).not.toContainEqual(expect.stringContaining('Harness A'));
  const kept = await page.evaluate(async () => {
    const result = await window.maws.invoke('layout.get', { key: 'space.@home' });
    return JSON.stringify(result);
  });
  expect(kept, 'the unsaved file is a tab of the home space').toContain(name);
});

test('another session comes by "+", by its menu and by a drag, once', async () => {
  test.setTimeout(120_000);
  const page = await start();
  await go(page, 'Harness A');
  await openSurface(page, 'Files');
  const id = `session:${await addressed(page, 'B')}`;

  await mainTabs(page).getByRole('button', { name: 'Add a tool' }).click();
  await shoot(page, 'add-menu');
  await page.getByRole('menuitem', { name: /Harness B/ }).click();
  await expect(mainTabById(page, id)).toHaveAttribute('aria-selected', 'true');
  await choose(page, mainTabById(page, id), 'Close');

  await (await sidebarRow(page, 'Harness B')).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open here, in the right sidebar' }).click();
  await expect(sideTabById(page, id)).toBeVisible();
  await expect(side(page).getByRole('textbox', { name: 'Message' })).toBeVisible();

  await drag(page, await sidebarRow(page, 'Harness B'), mainTabs(page).getByRole('tablist', { name: 'Main space tabs' }), undefined, { x: 0.8, y: 0.5 });
  await expect(mainTabById(page, id), 'moved, for it is here already').toBeVisible();
  await expect(sideTabById(page, id)).toHaveCount(0);
  await expect((await sidebarRow(page, 'Harness A')), 'the session whose space is shown').toHaveAttribute('aria-selected', 'true');
  await expect((await sidebarRow(page, 'Harness B')), 'never the guest').toHaveAttribute('aria-selected', 'false');
});

test('two sessions that ask, both in view: a key answers the one it is pressed in', async () => {
  test.setTimeout(120_000);
  const page = await start([1440, 860], scenarioOf((scenario) => {
    const asked = JSON.stringify((fixture('test/fixtures/shell/nine-sessions.json').attention as Array<{ items: Array<{ kind: string }> }>).find((one) => one.items[0]?.kind === 'permission'));
    const by = (session: 'A' | 'B', request: string) => JSON.parse(asked
      .replaceAll('app-3eb04b84', session)
      .replaceAll('3eb04b84-ee74-4b66-bfbf-164bcd3c72a4', `00000000-0000-4000-8000-00000000000${session.toLowerCase()}`)
      .replaceAll('f55b580f-ceae-4305-b69d-519b2626072e', request)
      .replaceAll('3eb04b84', request)) as Record<string, unknown>;
    scenario.attention = [by('A', 'request-a'), by('B', 'request-b')];
    scenario.timeline = [{ at: 1_000, op: 'attention', ...by('B', 'request-b2') }];
  }));
  const id = `session:${await addressed(page, 'B')}`;
  const asks = (scope: Locator) => scope.getByRole('group', { name: 'Approval needed' });
  await go(page, 'Harness A');
  await (await sidebarRow(page, 'Harness B')).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open here, in the right sidebar' }).click();
  await expect(asks(main(page))).toBeVisible();
  await expect(asks(side(page))).toBeVisible();
  await page.waitForTimeout(600); // past the prompts' first 400 ms, which take no key

  await (await sidebarRow(page, 'Harness A')).focus();
  await page.keyboard.press('Meta+Enter');
  await page.waitForTimeout(300);
  await expect(asks(main(page)), 'the keyboard in neither: nothing is answered').toBeVisible();
  await expect(asks(side(page))).toBeVisible();

  await side(page).getByRole('textbox', { name: 'Message' }).click();
  await shoot(page, 'two-that-ask');
  await page.keyboard.press('Meta+Enter');
  await expect(asks(side(page)), 'the guest answered').toHaveCount(0);
  await expect(asks(main(page)), 'and not the session it stands beside').toBeVisible();

  // a visit for what waits uncovers it where the chat is: here in the closed right sidebar of its own space
  await go(page, 'Harness B');
  await openSurface(page, 'Files');
  await choose(page, mainTabById(page, id), 'Move to right sidebar');
  await sideColumn(page).getByRole('button', { name: 'Hide side column', exact: true }).click();
  await expect(side(page)).toHaveCount(0);
  await go(page, 'Harness A');
  await advance(1_000);
  await go(page, 'Harness B');
  await expect(asks(side(page))).toBeVisible();
  await expect(mainTabById(page, id), 'the chat was not moved for it').toHaveCount(0);
});

test('every tool of the "+" menu is drawn in both places, as one view that a move keeps', async () => {
  test.setTimeout(180_000);
  const page = await start();
  await go(page, 'Harness A');
  await openSurface(page, 'Files'); // the right sidebar stays open under what comes and goes
  const files = (await side(page).locator('[data-tab-id]').first().getAttribute('data-tab-id'))!;
  const chat = `session:${await addressed(page, 'A')}`;
  const add = mainTabs(page).getByRole('button', { name: 'Add a tool' });
  const another = page.getByRole('menuitem', { name: /Harness B/ });
  await add.click();
  await expect(another).toBeVisible();
  const names = (await page.getByRole('menu').getByRole('menuitem').allTextContents()).filter((name) => !name.includes('Harness B'));
  await page.keyboard.press('Escape');
  expect(names).toEqual(expect.arrayContaining(['Agents', 'Peers', 'Review', 'Terminal', 'Files', 'Background', 'Session info', 'Tasks', 'Sheet', 'Source control', 'Side', 'Artifacts', 'Browser']));

  // Files is open already, so its item brings that tab forward: the two moves are made with it, from the right
  await choose(page, sideTabById(page, files), 'Move to main space');
  const tree = (scope: Locator) => scope.locator(`[data-tab-body="${files}"] > div > :first-child`).first();
  await mark(tree(main(page)));
  await choose(page, mainTabById(page, files), 'Move to right sidebar');
  expect(await marked(tree(side(page))), 'Files: the same view').toBe(true);

  for (const name of names.filter((one) => one !== 'Files')) await test.step(name, async () => {
    await add.click();
    await page.getByRole('menuitem', { name, exact: true }).click();
    const opened = async (scope: Locator) => (await scope.locator('[data-tab-id]').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('data-tab-id')!))).filter((id) => id !== chat && id !== files);
    await expect.poll(() => opened(mainTabs(page)), { message: `${name} in the main space` }).toHaveLength(1);
    const [id] = await opened(mainTabs(page));
    const view = (scope: Locator) => scope.locator(`[data-tab-body$="${id}"] > div > :first-child`).first();
    const drawn = async (scope: Locator, place: string) => {
      await expect(view(scope), `${name} drawn ${place}`).toBeVisible();
      const box = (await view(scope).boundingBox())!;
      expect([box.width > 200, box.height > 100], `${name} fills its place ${place}: ${box.width} × ${box.height}`).toEqual([true, true]);
    };
    await drawn(main(page), 'in the main space');
    await mark(view(main(page)));
    await choose(page, mainTabById(page, id!), 'Move to right sidebar');
    await drawn(side(page), 'on the right');
    expect(await marked(view(side(page))), `${name}: the same view on the right`).toBe(true);
    await choose(page, sideTabById(page, id!), 'Move to main space');
    await drawn(main(page), 'in the main space again');
    expect(await marked(view(main(page))), `${name}: the same view back in the main space`).toBe(true);
    await choose(page, mainTabById(page, id!), 'Close');
    await expect(mainTabById(page, id!)).toHaveCount(0);
  });
  expect(launch!.consoleErrors(), 'the console stays free of errors').toEqual([]);
});

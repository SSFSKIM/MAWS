// The sidebar's compact row: physical geometry and portalled-menu hit targets need Electron
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar").
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type TestInfo } from '@playwright/test';
import { project, record } from '../test/support/builders';
import { ScenarioFileSchema } from '../test/support/scenario';
import { launchMaws, test, type MawsLaunch } from './support/launch';
import { projectRow, sidebarOf, sidebarRow } from './support/sidebar';

const TITLE = 'Greet.py docstring UI test';
const SIZES = [{ width: 1280, height: 820 }, { width: 1512, height: 982 }, { width: 900, height: 820 }, { width: 620, height: 820 }] as const;

async function size(maws: MawsLaunch, width: number, height: number): Promise<void> {
  await maws.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, h), [width, height] as const);
  await expect.poll(() => maws.page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
}

async function advance(maws: MawsLaunch, at: number): Promise<void> {
  await maws.app.evaluate((_electron, at) => {
    const scenario = (globalThis as { __maws_scenario?: { advanceTo(ms: number): unknown } }).__maws_scenario;
    if (!scenario) throw new Error('Missing manual scenario clock');
    return scenario.advanceTo(at); // M5b fix round 2: on the daemon shape a relay to mawsd, awaited (D11)
  }, at);
}

async function attachSidebarStates(maws: MawsLaunch, info: TestInfo, state: 'rows' | 'search'): Promise<void> {
  const { page } = maws;
  for (const { width, height } of SIZES) {
    await size(maws, width, height);
    if (await sidebarOf(page).evaluate((node) => node.hasAttribute('inert'))) {
      await page.getByRole('banner').getByRole('button', { name: 'Toggle sidebar', exact: true }).click();
    }
    await expect(sidebarOf(page)).toHaveJSProperty('inert', false);
    await page.mouse.move(width - 8, height - 8);
    await expect(page.locator('[data-hover-card]')).toHaveCount(0);
    if (state === 'search') {
      await expect(sidebarOf(page).locator('[data-kind="session"]')).toHaveCount(785);
      await expect(sidebarOf(page).getByRole('button', { name: 'Search inside conversations', exact: true })).toBeInViewport(); // the word cut (W41): no query in its words
    }
    const name = `ux1-sidebar-${state}-${width}x${height}.png`;
    const path = info.outputPath(name);
    await page.screenshot({ path, animations: 'disabled' });
    await info.attach(name, { path, contentType: 'image/png' });
  }
  await size(maws, 1280, 820);
}

test('UX1: titles keep their width on hover and conversation search stays reachable above 785 uncapped results', async ({ mawsEnv }, info) => {
  test.setTimeout(120_000);
  const root = mkdtempSync(join(tmpdir(), 'maws-sidebar-acceptance-'));
  const directory = join(root, 'chosen');
  mkdirSync(directory);
  const chosen = project('chosen', 0, { directory });
  const sessions = Array.from({ length: 785 }, (_, index) => record(`sidebar-${index}`, {
    projectId: chosen.id, directory,
    title: { text: index === 0 ? TITLE : `test conversation ${index}`, source: 'user' },
    updatedAt: index === 0 ? new Date(Date.now() - 3_600_000).toISOString() : '2026-10-24T09:00:00Z', // one of today's, over what has gone quiet
    unread: index === 0,
    worktree: index === 0 ? { path: join(root, 'worktree'), branch: 'acceptance' } : null,
  }));
  const otherDirectory = join(root, 'other');
  mkdirSync(otherDirectory);
  const other = project('other', 1, { directory: otherDirectory });
  const elsewhere = record('elsewhere', { projectId: other.id, directory: otherDirectory, updatedAt: '2026-10-24T08:00:00Z' });
  const fixture = join(root, 'scenario.json');
  writeFileSync(fixture, JSON.stringify(ScenarioFileSchema.parse({
    version: 1, projects: [chosen, other], sessions: [...sessions, elsewhere], digests: [], engine: [], attention: [],
    timeline: [{ at: 1000, op: 'session', record: { ...elsewhere, updatedAt: new Date(Date.now() + 86_400_000).toISOString() } }],
  })));
  const maws = await launchMaws({ env: { ...mawsEnv, MAWS_HARNESS: '0', MAWS_E2E_FOREGROUND: '0', MAWS_SESSION_SOURCE: `stub:${fixture}`, MAWS_SCENARIO_CLOCK: 'manual' } });
  try {
    const { page } = maws;
    await size(maws, 1280, 820);
    const row = await sidebarRow(page, TITLE);
    await page.mouse.move(700, 400);
    const title = row.locator('[data-session-title]');
    const age = row.locator('[data-session-age]');
    const [rest, rowBox, worktreeBox, ageRest] = [await title.boundingBox(), await row.boundingBox(), await row.getByRole('img', { name: 'Worktree', exact: true }).boundingBox(), await age.boundingBox()];
    for (const box of [rest, rowBox, worktreeBox, ageRest]) expect(box).not.toBeNull();
    // At rest the title has the row but for its mark, its worktree mark, its age and the spacing between them
    expect(rest!.width, 'the title uses the remaining width after its marks and its age').toBeGreaterThanOrEqual(rowBox!.width - worktreeBox!.width - ageRest!.width - 56);
    await row.hover();
    const snooze = row.getByRole('button', { name: 'Snooze', exact: true });
    const complete = row.getByRole('button', { name: 'Complete', exact: true });
    await expect(snooze).toBeVisible();
    await expect(age, 'the acts take the age’s place').toHaveCount(0);
    const [hovered, over, snoozeBox, completeBox] = [await title.boundingBox(), await row.boundingBox(), await snooze.boundingBox(), await complete.boundingBox()];
    expect({ x: hovered!.x, y: hovered!.y, row: over }, 'nothing moves but the title’s end').toEqual({ x: rest!.x, y: rest!.y, row: rowBox });
    for (const box of [snoozeBox!, completeBox!]) {
      expect(Math.min(box.width, box.height), 'a target of 24px').toBeGreaterThanOrEqual(24);
      expect(box.y >= rowBox!.y && box.y + box.height <= rowBox!.y + rowBox!.height, 'inside its row').toBe(true);
    }
    expect(hovered!.x + hovered!.width, 'the title ends before the acts').toBeLessThanOrEqual(snoozeBox!.x);
    expect(snoozeBox!.x + snoozeBox!.width, 'Snooze and Complete are separate targets').toBeLessThanOrEqual(completeBox!.x);
    // For the owner's look at the row: the hover card, which opens after its delay, then the row's menu
    const shoot = async (name: string) => info.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
    await page.locator('[data-hover-card]').first().waitFor({ state: 'visible', timeout: 3_000 }).catch(() => undefined);
    await shoot('attention-row-hover-card');
    await row.click({ button: 'right' });
    const rowMenu = page.getByRole('menu');
    await expect(rowMenu).toBeVisible();
    await shoot('attention-row-menu');
    await rowMenu.getByRole('menuitem', { name: 'Mark read', exact: true }).click();
    await expect(rowMenu).toHaveCount(0);
    await row.click({ button: 'right' });
    await expect(rowMenu.getByRole('menuitem', { name: 'Mark unread', exact: true }), 'read, by its menu alone').toBeVisible();
    await page.keyboard.press('Escape');
    await expect(rowMenu).toHaveCount(0);
    await expect(row, 'and never opened').toHaveAttribute('aria-selected', 'false');
    // the menu hands the focus back to its row; the pictures hold none in the sidebar
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.mouse.move(700, 400);
    await attachSidebarStates(maws, info, 'rows');

    // A portal may be outside the sidebar's DOM box, but it is still the person's current sidebar action.
    await row.click({ button: 'right' });
    const contextMenu = page.getByRole('menu');
    await expect(contextMenu).toBeVisible();
    const menuBox = await contextMenu.boundingBox();
    await page.mouse.move(menuBox!.x + menuBox!.width - 4, menuBox!.y + 8);
    await advance(maws, 1000);
    const projects = sidebarOf(page).locator('[data-kind="project"]');
    await expect(projects.first()).toHaveAttribute('aria-label', 'chosen');
    await page.keyboard.press('Escape');
    await expect(contextMenu).toHaveCount(0);
    await page.mouse.move(700, 400);
    await page.locator('[data-region="main"]').getByRole('button', { name: /Overview/ }).focus();
    await expect(projects.first()).toHaveAttribute('aria-label', 'other');

    const input = sidebarOf(page).getByRole('searchbox', { name: 'Search projects and sessions' });
    await input.fill('test');
    await expect(sidebarOf(page).locator('[data-kind="session"]')).toHaveCount(785);
    await expect(projectRow(page, 'chosen').getByLabel('785 matching sessions')).toBeVisible();
    await attachSidebarStates(maws, info, 'search');
    const search = sidebarOf(page).getByRole('button', { name: 'Search inside conversations', exact: true }); // the word cut (W41): the query is carried, not repeated
    await expect(search).toBeInViewport();
    const before = await search.boundingBox();
    await sidebarOf(page).getByTestId('sidebar-tree').evaluate((node) => { node.scrollTop = node.scrollHeight; });
    expect(await search.boundingBox(), 'the search action is outside the long results scroller').toEqual(before);
    await input.focus();
    await page.keyboard.press('Tab');
    await expect(search).toBeFocused();
    await page.keyboard.press('Enter');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(palette).toBeVisible();
    await expect(palette.getByRole('combobox')).toHaveValue('test');
    expect(maws.consoleErrors()).toEqual([]);
  } finally {
    await maws.cleanup();
    rmSync(root, { recursive: true, force: true });
  }
});

// Chromium removes hovered/focused elements without necessarily emitting pointerleave or blur.
// Exercise those native lifecycle edges, not synthetic replacement events that would hide a stuck hold.
test('UX1: ordering resumes after Escape removes a hovered portal and after the focused row disappears', async ({ mawsEnv }) => {
  const root = mkdtempSync(join(tmpdir(), 'maws-sidebar-lifecycle-'));
  const alphaDirectory = join(root, 'alpha');
  const betaDirectory = join(root, 'beta');
  mkdirSync(alphaDirectory);
  mkdirSync(betaDirectory);
  const alpha = project('alpha', 0, { directory: alphaDirectory });
  const beta = project('beta', 1, { directory: betaDirectory });
  const first = record('first', { projectId: alpha.id, directory: alphaDirectory, updatedAt: '2026-10-24T10:00:00Z' });
  const second = record('second', { projectId: alpha.id, directory: alphaDirectory, updatedAt: '2026-10-24T09:00:00Z' });
  const elsewhere = record('elsewhere', { projectId: beta.id, directory: betaDirectory, updatedAt: '2026-10-24T08:00:00Z' });
  const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const fixture = join(root, 'scenario.json');
  writeFileSync(fixture, JSON.stringify(ScenarioFileSchema.parse({
    version: 1, projects: [alpha, beta], sessions: [first, second, elsewhere], digests: [], engine: [], attention: [],
    timeline: [
      { at: 1000, op: 'session', record: { ...elsewhere, title: { text: 'Elsewhere after hover', source: 'user' }, updatedAt: future(1) } },
      { at: 2000, op: 'session', record: { ...first, title: { text: 'First after pointer', source: 'user' }, updatedAt: future(2) } },
      { at: 3000, op: 'removeSession', appSessionId: first.appId },
      { at: 4000, op: 'session', record: { ...second, title: { text: 'Second after removal', source: 'user' }, updatedAt: future(3) } },
    ],
  })));
  const maws = await launchMaws({ env: { ...mawsEnv, MAWS_HARNESS: '0', MAWS_E2E_FOREGROUND: '0', MAWS_SESSION_SOURCE: `stub:${fixture}`, MAWS_SCENARIO_CLOCK: 'manual' } });
  try {
    const { page } = maws;
    await size(maws, 1280, 820);
    await sidebarRow(page, 'first'); // alpha open, and the folded list that holds it
    const sidebar = sidebarOf(page);
    const projects = sidebar.locator('[data-kind="project"]');
    await page.locator('[data-region="main"]').getByRole('button', { name: /Overview/ }).focus();
    await sidebar.getByRole('treeitem', { name: 'first', exact: true }).hover();
    const card = page.getByRole('dialog', { name: 'first', exact: true });
    await expect(card).toBeVisible();
    await card.hover();
    await advance(maws, 1000);
    // beta has the latest movement now; the pointer on the card holds the order
    await expect(projects.first()).toHaveAttribute('aria-label', 'alpha');
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await expect(projects.first()).toHaveAttribute('aria-label', 'beta');

    await page.mouse.move(1100, 700);
    await advance(maws, 2000);
    const focused = sidebar.getByRole('treeitem', { name: 'First after pointer', exact: true });
    await expect(focused).toBeVisible();
    await expect(projects.first()).toHaveAttribute('aria-label', 'alpha');
    await focused.focus();
    await expect(focused).toBeFocused();
    await advance(maws, 3000);
    await expect(focused).toHaveCount(0);
    // The keyboard goes to what stood beside the row that went, and holds the order there until it leaves
    await expect(sidebar.locator('[data-tree-id="fold:snoozed"]')).toBeFocused();
    await expect(projects.first()).toHaveAttribute('aria-label', 'alpha');
    await page.locator('[data-region="main"]').getByRole('button', { name: /Overview/ }).focus();
    await expect(projects.first()).toHaveAttribute('aria-label', 'beta');

    await advance(maws, 4000);
    await expect(sidebar.getByRole('treeitem', { name: 'Second after removal', exact: true })).toBeVisible();
    await expect(projects.first()).toHaveAttribute('aria-label', 'alpha');
    expect(maws.consoleErrors()).toEqual([]);
  } finally {
    await maws.cleanup();
    rmSync(root, { recursive: true, force: true });
  }
});

// What the drawn shell alone can show, in the real, quiet Electron app: the scenario supplies sessions, not replacement UI.
// The shell's logic is the unit tests' (src/renderer/src/app, panel, main and keymap).
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import type { CommandInput, CommandName, CommandResult } from '../src/shared/ipc/schema';
import { AppSessionIdSchema } from '../src/shared/graph/ids';
import { addressed, localRef } from './support/address';
import { test, type MawsLaunch } from './support/launch';
import { menu } from './support/menu';
import { sidebarRow } from './support/sidebar';
import { openSurface, sideColumn, sideGroup, sideTab, sideTabNames } from './support/shell';

test.use({
  mawsEnv: {
    MAWS_HARNESS: '0',
    MAWS_SESSION_SOURCE: 'stub:test/fixtures/panel/harness-sessions.json',
    MAWS_SCENARIO_CLOCK: 'manual',
    MAWS_E2E_FOREGROUND: '0',
  },
});
test.beforeAll(() => {
  // The scenario's real directory: Terminal and Files use it, never the owner's cwd.
  mkdirSync('/tmp/maws-harness/a', { recursive: true });
});

const main = (page: Page) => page.locator('[data-region="main"]');
const panel = (page: Page) => page.locator('[data-region="panel"]');
const sidebar = (page: Page) => page.locator('[data-region="sidebar"]');
const surface = (page: Page, id: string) => panel(page).locator(`[data-surface="${id}"]`);
// What a terminal shows, read from its emulator through the page's terminals seam (`window.__maws_terminals`).
const terminalLines = (page: Page, id: string) => page.evaluate((tid) => (window as unknown as { __maws_terminals?: { lines(id: string): string[] | null } }).__maws_terminals?.lines(tid) ?? null, id);
const stack = (page: Page) => panel(page).locator('[data-surface]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-surface')));

async function invoke<N extends CommandName>(page: Page, name: N, input: CommandInput<N>): Promise<CommandResult<N>> {
  return page.evaluate(([n, i]) => window.maws.invoke(n as never, i as never), [name as string, input as unknown] as const) as Promise<CommandResult<N>>;
}
function value<N extends CommandName>(result: CommandResult<N>) {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

// Drive the native window, not a CDP viewport: hit testing and the window's resize listeners see the same size.
async function size(maws: MawsLaunch, width: number, height: number): Promise<void> {
  await maws.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, h), [width, height] as const);
  await expect.poll(() => maws.page.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([width, height]);
}
async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  expect(rect, 'the element has a layout box').not.toBeNull();
  return rect!;
}
async function openSession(page: Page): Promise<void> {
  await expect(page.getByTestId('sidebar-tree')).toBeVisible({ timeout: 15_000 });
  await (await sidebarRow(page, 'Harness A')).click();
  await expect(page.locator('[data-chrome-tabs]').getByRole('tab', { name: 'Harness A', exact: true })).toHaveAttribute('aria-selected', 'true');
}

// The upper group's strip once its fit holds still (two reads that agree) and keeps `fitTabs`' rule (UX wave U8b, M2,
// decision 5; panel/TabStrip.tsx): one tab in view, never an icon; the tabs not in view whole or icons, the icons the
// rightmost of them; the tab in view cut only once every other is an icon, never under 72 px; an icon 28 px wide, its
// title its name; and no sideways scroll while the tab in view could still give up width.
interface FittedTab { shape: string; selected: boolean; width: number; name: string }
async function fittedStrip(page: Page, message: string): Promise<FittedTab[]> {
  const read = () =>
    sideGroup(page, 'upper').locator('[data-side-strip] [role="tablist"]').evaluate((list) => ({
      overflow: list.scrollWidth - list.clientWidth,
      tabs: Array.from(list.querySelectorAll('[data-tab-id]')).map((tab) => {
        const button = tab.querySelector('[role="tab"]')!;
        return { shape: tab.getAttribute('data-tab-shape') ?? '', selected: button.getAttribute('aria-selected') === 'true', width: Math.round(tab.getBoundingClientRect().width), name: button.getAttribute('aria-label') ?? button.textContent ?? '' };
      }),
    }));
  let last = '';
  let tabs: FittedTab[] = [];
  await expect
    .poll(async () => {
      const strip = await read();
      tabs = strip.tabs;
      const now = JSON.stringify(strip);
      const still = now === last;
      last = now;
      return still ? fitBreaks(strip) : ['not settled'];
    }, { message: `the strip ${message} keeps the fit rule`, timeout: 10_000 })
    .toEqual([]);
  return tabs;
}
function fitBreaks({ overflow, tabs }: { overflow: number; tabs: FittedTab[] }): string[] {
  const shown = tabs.filter((tab) => tab.selected);
  if (shown.length !== 1) return [`${shown.length} tabs in view`];
  const inView = shown[0]!;
  const others = tabs.filter((tab) => !tab.selected);
  const broken: string[] = [];
  if (inView.shape === 'icon') broken.push('the tab in view is an icon');
  if (others.some((tab) => tab.shape === 'cut')) broken.push('a tab not in view is cut');
  const firstIcon = others.findIndex((tab) => tab.shape === 'icon');
  if (firstIcon !== -1 && others.slice(firstIcon).some((tab) => tab.shape !== 'icon')) broken.push('a tab right of an icon keeps its title');
  if (inView.shape === 'cut' && others.some((tab) => tab.shape !== 'icon')) broken.push('the tab in view is cut while another keeps its title');
  if (inView.shape === 'cut' && inView.width < 72 - 1) broken.push(`the tab in view cut to ${inView.width} px`);
  for (const tab of others.filter((other) => other.shape === 'icon')) {
    if (Math.abs(tab.width - 28) > 1) broken.push(`${tab.name}: an icon ${tab.width} px wide`);
    if (tab.name === '') broken.push('an icon without its title as name');
  }
  if ((inView.shape === 'whole' || (inView.shape === 'cut' && inView.width > 72 + 1)) && overflow > 2) broken.push(`the strip scrolls ${overflow} px while a tab could still give up width`);
  return broken;
}

// One window, as a person takes it: View's Terminal, Review and Files show, hand the keyboard over and hide again (UX wave
// U6b-5a, B1; a key equivalent cannot be pressed through Playwright, support/menu.ts, so the installed items are clicked by
// id); the strip of five tabs shrinks to icons as the column narrows (UX wave U8b, decision 5); and the window made narrow
// sets the sidebar aside, then turns the surface into a sheet over the chat.
test('the side column: the menu shows and hides its tools with the keyboard, its strip shrinks to icons, and a narrow window makes it a sheet', async ({ maws }) => {
  test.setTimeout(120_000);
  const { app, page } = maws;
  await size(maws, 1512, 982);
  await openSession(page);
  const composer = main(page).getByRole('textbox', { name: 'Message' });
  const holds = (id: string) => page.evaluate((tool) => document.activeElement?.closest(`[data-region="panel"] [data-surface="${tool}"]`) != null, id);
  const click = async (id: string) => {
    await expect.poll(() => app.evaluate(({ Menu }, item) => Menu.getApplicationMenu()?.getMenuItemById(item)?.enabled ?? null, id), { message: `${id} enabled` }).toBe(true);
    await menu(app, id);
  };
  // The terminal's shell has the keyboard: its emulator's input is focused once the shell has drawn a prompt (read
  // through the page's terminals seam, the terminal drawing on a canvas).
  const shellHasKeyboard = async (): Promise<string> => {
    const element = panel(page).locator('[data-surface="terminal"] [data-terminal-id]:visible');
    await expect(element).toHaveCount(1, { timeout: 15_000 });
    const terminal = (await element.getAttribute('data-terminal-id'))!;
    await expect.poll(async () => (await terminalLines(page, terminal))?.some((line) => line.trim() !== '') ?? false, { timeout: 15_000, message: 'a prompt' }).toBe(true);
    await expect(element.locator('textarea.xterm-helper-textarea'), 'the shell has the keyboard').toBeFocused();
    return terminal;
  };
  await composer.click();
  await expect(composer).toBeFocused();
  for (const id of ['terminal', 'review', 'files']) {
    await click(`surface.${id}`);
    await expect.poll(() => stack(page), { message: `View ▸ ${id} shows it` }).toContain(id);
    if (id === 'terminal') {
      const terminal = await shellHasKeyboard();
      await page.keyboard.type('echo b1-$((40 + 2))');
      await page.keyboard.press('Enter');
      await expect.poll(async () => (await terminalLines(page, terminal))?.some((line) => line.trim() === 'b1-42') ?? false, { timeout: 10_000, message: 'what is typed goes to the shell' }).toBe(true);
    } else await expect.poll(() => holds(id), { message: `View ▸ ${id} gives it the keyboard` }).toBe(true);
    await click(`surface.${id}`);
    await expect.poll(() => stack(page), { message: `View ▸ ${id} again hides it` }).not.toContain(id);
    await expect(sideColumn(page), `hiding ${id} hides the column`).toHaveCount(0);
    await expect(composer, `hiding ${id} gives the composer the keyboard`).toBeFocused();
  }
  // the open-column path: with the column open on Review, View ▸ Terminal shows the terminal and gives it the keyboard
  await click('surface.review');
  await expect.poll(() => holds('review'), { message: 'Review has the keyboard' }).toBe(true);
  await click('surface.terminal');
  await expect.poll(() => stack(page), { message: 'View ▸ Terminal over Review shows the terminal' }).toContain('terminal');
  await shellHasKeyboard();
  await click('surface.terminal');
  await expect.poll(() => stack(page), { message: 'View ▸ Terminal again hides the column' }).not.toContain('terminal');
  await expect(sideColumn(page), 'the column is hidden').toHaveCount(0);
  await expect(composer, 'the composer has the keyboard back').toBeFocused();

  // Five tabs, Session info in view, so the column is a narrow tool's: at its automatic width, then at its least
  await size(maws, 1280, 820);
  await openSurface(page, 'Session info');
  await sideGroup(page, 'upper').getByRole('button', { name: 'Add a tool', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Background', exact: true }).click();
  await expect.poll(() => stack(page)).toEqual(['background']);
  // without a tool's suffix: a terminal names its shell's title after its own
  await expect.poll(async () => (await sideTabNames(page, 'upper')).map((name) => name.split(' · ')[0]!.trim())).toEqual(['Terminal', 'Review', 'Files', 'Session info', 'Background']);
  await sideTab(sideColumn(page), 'Session info').click();
  await expect.poll(() => stack(page)).toEqual(['session-info']);
  const resizer = panel(page).getByRole('separator', { name: 'Resize right panel', exact: true });
  await expect(resizer, 'a narrow tool’s automatic width').toHaveAttribute('aria-valuenow', '360');
  await fittedStrip(page, 'at 360 px');
  await resizer.focus();
  await page.keyboard.press('Home');
  await expect(resizer).toHaveAttribute('aria-valuenow', '280');
  const least = await fittedStrip(page, 'at 280 px');
  expect(least.map((tab) => tab.shape), 'at the minimum every tab not in view is an icon and the tab in view is cut').toEqual(['icon', 'icon', 'icon', 'cut', 'icon']);

  // At 900 px the sidebar yields to the surface, and comes back as an overlay
  await openSurface(page, 'Files');
  await size(maws, 900, 820);
  await expect(sidebar(page)).toHaveJSProperty('inert', true);
  expect((await box(sidebar(page))).width).toBe(0);
  const beforeOverlay = await box(main(page));
  const beside = await box(panel(page));
  expect(beforeOverlay.width).toBeGreaterThan(0);
  expect(Math.round(beforeOverlay.x + beforeOverlay.width)).toBe(Math.round(beside.x));
  expect(Math.round(beside.x + beside.width)).toBe(900);
  await page.getByRole('banner').getByRole('button', { name: 'Toggle sidebar', exact: true }).click();
  await expect(sidebar(page)).toHaveJSProperty('inert', false);
  expect((await box(main(page))).width, 'the temporary sidebar overlays without squeezing main').toBe(beforeOverlay.width);
  const search = sidebar(page).getByRole('searchbox');
  await search.fill('Harness');
  await page.keyboard.press('Escape');
  await expect(search, 'clear the filter before leaving the overlay').toBeFocused();
  await expect(search).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(sidebar(page)).toHaveJSProperty('inert', true);

  // At 620 px the surface is a sheet over the chat, dismissed by Escape and by a press beside it
  await size(maws, 620, 820);
  // Native resize completion is not the sheet's React commit or its keyboard-focus boundary.
  await expect(page.getByRole('button', { name: 'Close surface sheet', exact: true })).toBeVisible();
  await expect(panel(page)).toHaveCSS('position', 'absolute');
  await expect(main(page)).toHaveJSProperty('inert', true); // the sheet owns input; covered content must not take focus
  const sheet = await box(panel(page));
  expect((await box(main(page))).width, 'a sheet overlays rather than reserving a side column').toBe(620);
  expect(sheet.x).toBeGreaterThan(0);
  expect(Math.round(sheet.x + sheet.width)).toBe(620);
  const sheetControl = surface(page, 'files').getByRole('button', { name: 'Refresh', exact: true });
  await page.keyboard.press('Shift'); // the focus stands for the keyboard's, whose focus opens a tip
  await sheetControl.focus();
  await expect(sheetControl).toBeFocused();
  // board ticket 815: the focused glyph's tip shows, and the first Escape is the tip's (it closes it, the sheet stays); the
  // next is the sheet's
  await expect(page.getByRole('tooltip'), 'the focused glyph’s tip').toHaveText('Refresh');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(sheetControl, 'the tip closed, the keyboard where it was').toBeFocused();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await box(panel(page))).width).toBe(0);
  await openSurface(page, 'Files');
  await page.getByRole('button', { name: 'Close surface sheet', exact: true }).click({ position: { x: 5, y: 60 } });
  await expect.poll(async () => (await box(panel(page))).width).toBe(0);
  await size(maws, 900, 820);
  await expect(sidebar(page), 'no surface, so the sidebar is back').toHaveJSProperty('inert', false);
  expect(maws.consoleErrors()).toEqual([]);
});

// The word cut (W13): a file tab's mark is the file glyph, where the extension's badge was; the extension is in its name.
// Session tabs (2026-12-22, "What tabs are called"): in a row whose names do not all fit, a file's tab behind the front one
// is its icon with its pin and its dirty mark, its name still its accessible name and its path its tip; in a row they fit,
// it has its name and its Close too.
test('Acceptance: compact inactive file tabs contain their file glyph, pin, dirty mark and close hit target', async () => {
  test.setTimeout(90_000);
  const { restoreWithTab, withProduct } = await import('./support/code-product');
  const names = Array.from({ length: 10 }, (_, index) => `adornment-heavy-context-${index}.typescript`);
  await withProduct(async (p) => {
    const { maws, page, scratch } = p;
    const [machine, session] = [await localRef(page), await addressed(page, scratch.appSessionId)]; // the page's tabs hold addresses
    await size(maws, 1280, 820);
    // restoreWithTab reads persisted layout; a selected DOM tab can precede that write.
    await expect.poll(async () => {
      const saved = value(await invoke(page, 'layout.get', { key: 'main.tabs' })).value as import('../src/shared/ipc/schema/layout').LayoutMain | null;
      if (!saved) return false;
      return saved.sets[saved.current]?.panes.some((pane) => pane.tabs.some((tab) => tab.id === `session:${session}`)) ?? false;
    }, { message: 'the scratch session reached the persisted current tab set before restoring file tabs' }).toBe(true);
    await restoreWithTab(p, names.map((name): import('../src/shared/ipc/schema/layout').TabRef => ({ id: `file:${machine}:${scratch.path(name)}`, kind: 'file', appSessionId: AppSessionIdSchema.parse(session), path: scratch.path(name), line: null, machine, pinned: true })));
    const name = names.at(-1)!;
    const tab = page.locator('[data-chrome-tabs]').getByRole('tab', { name, exact: true });
    await expect(tab).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
    const viewer = main(page).locator(`[data-file-viewer][data-path="${scratch.path(name)}"]`);
    await expect(viewer).toHaveAttribute('data-editable', 'true');
    await viewer.locator('.cm-content .cm-line').first().click({ position: { x: 3, y: 4 } });
    await page.keyboard.type('// unsaved tab');
    await page.keyboard.press('Enter');
    await expect(tab).toHaveAttribute('data-dirty', 'true');
    await menu(maws.app, 'diagnostics.open'); // another tab takes the front
    await expect(tab).toHaveAttribute('aria-selected', 'false');
    await expect(tab.getByRole('img', { name: 'Pinned', exact: true })).toBeVisible();
    await expect(tab.getByRole('img', { name: 'Unsaved changes', exact: true })).toBeVisible();
    await expect(tab.locator(':scope > svg'), 'W13: the file glyph marks the tab').toHaveCount(1);
    await expect(tab, 'W13: no extension badge beside the name').not.toContainText('TYPESCRIPT');
    // what the tab draws, each part's box, from left to right: hidden parts, and a tip's description (board ticket 815), draw none
    const drawn = () => tab.evaluate((node) => {
      const bounds = node.getBoundingClientRect();
      const parts = Array.from(node.children)
        .flatMap((child) => (getComputedStyle(child).display === 'contents' ? Array.from(child.children) : [child]))
        .map((child) => child.getBoundingClientRect())
        .filter((rect) => rect.width > 0);
      return {
        parts: parts.length,
        inside: parts.every((part) => part.left >= bounds.left && part.right <= bounds.right),
        noOverlap: parts.every((part, index) => index === 0 || part.left >= parts[index - 1]!.right),
      };
    });
    const list = page.locator('[data-chrome-tabs] [role="tablist"]');
    const closeOf = (scope: Locator) => scope.getByRole('button', { name: `Close ${name}`, exact: true });
    await size(maws, 900, 820);
    await expect(list, 'the names do not all fit').toHaveAttribute('data-tight', 'true');
    await tab.hover();
    await expect(tab.locator('[data-tab-title]'), 'the icon stands for the name').toBeHidden();
    await expect(closeOf(tab)).toBeHidden();
    expect((await box(tab)).width, 'decorated tabs stay compact instead of retaining their full title width').toBeLessThanOrEqual(160);
    await expect.poll(drawn, { message: 'the glyph, the pin and the dirty mark stay inside their own inactive tab, without overlap' }).toEqual({ parts: 3, inside: true, noOverlap: true });

    // a row with room: every other tab but the chat closed, the file behind the chat
    await size(maws, 1280, 820);
    for (const other of ['Diagnostics', ...names.slice(0, -1)]) {
      const gone = page.locator('[data-chrome-tabs]').getByRole('tab', { name: other, exact: true });
      await gone.click({ button: 'middle' });
      await expect(gone).toHaveCount(0);
    }
    await page.locator(`[data-chrome-tabs] [data-tab-id="session:${session}"]`).click();
    await expect(tab).toHaveAttribute('aria-selected', 'false');
    await expect(list, 'the names fit').not.toHaveAttribute('data-tight');
    await tab.hover(); // reveals Close without activating the inactive tab
    await expect(closeOf(tab)).toBeVisible();
    await expect.poll(drawn, { message: 'the marks, the name and Close stay inside the tab, without overlap' }).toEqual({ parts: 5, inside: true, noOverlap: true });
    await expect.poll(() => tab.evaluate((node) => {
      const close = node.querySelector<HTMLButtonElement>('button')!;
      const target = close.getBoundingClientRect();
      const title = node.querySelector<HTMLElement>('[data-tab-title]')!.getBoundingClientRect();
      // the word cut's fix wave for M4: the stem clips first, keeping a little of itself drawn; the extension stays drawn
      // in the title, whole unless the title is too narrow for both
      const suffix = node.querySelector<HTMLElement>('[data-tab-suffix]');
      const kept = suffix?.getBoundingClientRect();
      const stem = suffix?.previousElementSibling?.getBoundingClientRect();
      return {
        suffixKept: suffix?.textContent === '.typescript' && kept !== undefined && kept.width > 0 && kept.left >= title.left - 0.5 && kept.right <= title.right + 0.5
          && (suffix.scrollWidth <= Math.ceil(kept.width) || kept.right >= title.right - 0.5),
        stemShown: stem !== undefined && stem.width > 4 && stem.left >= title.left - 0.5,
        closeHit: close.contains(document.elementFromPoint(target.x + target.width / 2, target.y + target.height / 2)),
      };
    }), { message: 'the name’s extension is drawn and Close is hit where it is drawn' }).toEqual({ suffixKept: true, stemShown: true, closeHit: true });
    await tab.click();
    await menu(maws.app, 'file.save');
    await expect(tab).not.toHaveAttribute('data-dirty');
  }, (scratch) => {
    for (const name of names) writeFileSync(scratch.path(name), 'export const value = 1;\n');
  });
});

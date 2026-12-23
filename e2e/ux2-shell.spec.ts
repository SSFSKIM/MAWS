// UX2-L acceptance in the real, quiet Electron app: the scenario supplies sessions, not replacement UI.
// launchMaws owns an isolated profile/config/shell home per case. Screenshots are report attachments, not baselines.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { parseScenario } from '../test/support/scenario';
import { scratchMarketplace, writePluginCliStub } from '../test/support/plugin-cli-stub';
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import type { CommandInput, CommandName, CommandResult } from '../src/shared/ipc/schema';
import { AppSessionIdSchema } from '../src/shared/graph/ids';
import { addressed, localRef } from './support/address';
import { chooseCustomize, customizeHead, customizePage } from './support/customize';
import { CATALOG_FIXTURES_ENV } from '../src/main/catalog/fetch';
import { launchMaws, REPO_ROOT, test, type MawsLaunch } from './support/launch';
import { menu } from './support/menu';
import { goToFileRow } from './support/go-to-file'; // UX wave U6b-3b
import { expectEmptyPane } from './support/empty-pane'; // the word cut (W22, W23)
import { expectDrawn } from './support/screen-reader-only';
import { sidebarRow } from './support/sidebar';
import { activeMainTab, backToTabs, cardFold, cardHeading, cardsLine, cardTitles, hideSurface, hideSurfaces, mountedTab, mountedTabs, moveSideTab, openAppDestination, openSurface, pageRegion, pageTitle, sessionCard, sessionCards, settingsDialog, sideColumn, sideGroup, sideTab, sideTabNames, unfoldSessionCard } from './support/shell';
import { formatChord } from '../src/shared/keymap/chord'; // UX wave U6b-5a
import { pointerOffToasts, zoomAct, zoomItemEnabled, zoomLineOf, zoomLines, zoomOfPage, zoomTo, type ZoomItem } from './support/zoom'; // UX wave U6b-5b

const SIZES = [{ width: 1280, height: 820 }, { width: 1512, height: 982 }] as const;
const ENV = {
  MAWS_HARNESS: '0',
  MAWS_SESSION_SOURCE: 'stub:test/fixtures/panel/harness-sessions.json',
  MAWS_SCENARIO_CLOCK: 'manual',
  MAWS_E2E_FOREGROUND: '0',
};
test.use({ mawsEnv: ENV });
test.beforeAll(() => {
  // The scenario's real directories: Terminal and Files use these, never the owner's cwd.
  mkdirSync('/tmp/maws-harness/a', { recursive: true });
  mkdirSync('/tmp/maws-harness/b', { recursive: true });
});

const main = (page: Page) => page.locator('[data-region="main"]');
const panel = (page: Page) => page.locator('[data-region="panel"]');
const sidebar = (page: Page) => page.locator('[data-region="sidebar"]');
const surfaces = (page: Page) => page.locator('[data-surface-row]');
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
const layout = async (page: Page, key: 'regions' | 'panelTools.surfaces' | 'panelTools.groups' | 'panelTools.widths' | 'cards.open') => value(await invoke(page, 'layout.get', { key })).value;

// Drive the native window, not a CDP viewport: hit testing and the window's resize listeners see the same size.
async function size(maws: MawsLaunch, width: number, height: number): Promise<void> {
  await maws.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, h), [width, height] as const);
  await expect.poll(() => maws.page.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([width, height]);
}
async function shot(maws: MawsLaunch, info: TestInfo, state: string): Promise<void> {
  const { width, height } = await maws.page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const name = `ux2-${state}-${width}x${height}.png`;
  const path = info.outputPath(name);
  await maws.page.mouse.move(0, height - 1);
  await expect(maws.page.locator('[data-hover-card]')).toHaveCount(0);
  await maws.page.screenshot({ path, animations: 'disabled' });
  await info.attach(name, { path, contentType: 'image/png' });
}
async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  expect(rect, 'the element has a layout box').not.toBeNull();
  return rect!;
}
async function noReservedPanel(page: Page): Promise<void> {
  // Owner ruling: a surface is optional. No tool in view, and no session whose cards stand, reserves a right column.
  await expect(panel(page)).toHaveJSProperty('inert', true);
  await expect.poll(async () => (await box(panel(page))).width).toBe(0);
  await expect(main(page).getByRole('complementary', { name: 'Session cards' })).toHaveCount(0);
  await expect.poll(async () => {
    const rect = await box(main(page));
    return Math.round(rect.x + rect.width);
  }).toBe(await page.evaluate(() => innerWidth));
  await expect(main(page)).toHaveJSProperty('inert', false);
}
async function singleChromeRow(page: Page): Promise<void> {
  // Owner ruling: tabs share the window's chrome row, never a second full-width row below it.
  const chrome = page.locator('[data-chrome-tabs]');
  await expect(chrome.getByRole('tablist', { name: 'Main space tabs' })).toHaveCount(1);
  await expect(main(page).getByRole('tablist', { name: 'Main space tabs' })).toHaveCount(0);
  const header = await box(page.getByRole('banner'));
  const strip = await box(chrome.getByRole('tablist', { name: 'Main space tabs' }));
  expect(strip.y).toBeGreaterThanOrEqual(header.y);
  expect(strip.y + strip.height).toBeLessThanOrEqual(header.y + header.height);
  expect((await box(main(page))).y).toBe(header.y + header.height);
  // UX wave U7b (O-47): usage is a ring at the title bar's own right end, and the sidebar's foot holds no usage control.
  await expect(page.getByRole('banner').locator('[data-usage-ring]')).toBeVisible();
  await expect(page.getByRole('banner').locator('[data-usage-ring]')).toHaveAttribute('aria-label', /^Usage · /);
  await expect(sidebar(page).locator('footer [data-usage-ring], footer [data-usage-pill]')).toHaveCount(0);
}
// UX wave U7b (O-40): Settings is a dialog over the window and adds no tab; Esc closes it.
async function settingsAddsNoTab(maws: MawsLaunch): Promise<void> {
  const tabs = mountedTabs(maws.page); // the strip is hidden from accessibility under the dialog: its mounted tabs
  const before = await tabs.count();
  await menu(maws.app, 'settings.open');
  await expect(settingsDialog(maws.page)).toBeVisible();
  await expect(tabs, 'the tab count after ⌘, is unchanged').toHaveCount(before);
  await maws.page.keyboard.press('Escape');
  await expect(settingsDialog(maws.page)).toHaveCount(0);
}
async function openSession(page: Page): Promise<void> {
  await expect(page.getByTestId('sidebar-tree')).toBeVisible({ timeout: 15_000 });
  await (await sidebarRow(page, 'Harness A')).click();
  await expect(page.locator('[data-chrome-tabs]').getByRole('tab', { name: 'Harness A', exact: true })).toHaveAttribute('aria-selected', 'true');
}

// A group's tab titles in strip order without a tool's suffix (a terminal names its shell's title after its own).
const tabTitles = async (page: Page, group: 'upper' | 'lower') => (await sideTabNames(page, group)).map((name) => name.split(' · ')[0]!.trim());

// A resizer dragged along x by `dx` pixels (as shell.spec.ts drags one).
async function dragBy(page: Page, resizer: Locator, dx: number): Promise<void> {
  const rect = await box(resizer);
  const [x, y] = [rect.x + rect.width / 2, rect.y + rect.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 10 });
  await page.mouse.up();
}

// The upper group's strip once its fit holds still (two reads that agree) and keeps `fitTabs`' rule (UX wave U8b, M2,
// decision 5; panel/TabStrip.tsx): one tab in view, never an icon; the tabs not in view whole or icons, the icons the
// rightmost of them; the tab in view cut only once every other is an icon, never under 72 px; an icon 28 px wide, its
// title its name (and its tip, board ticket 815: read on pointing, `iconTipReadsName`); and no sideways scroll while the
// tab in view could still give up width.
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

// Identical measurement-only code runs before and after the chrome changes. The lead compares independent run artifacts.
// eslint-disable-next-line no-empty-pattern -- this case owns its isolated fixture launch
test('Chrome measurements: document, deck and live Customize at both desktop sizes', async ({}, info) => {
  test.setTimeout(120_000);
  const root = mkdtempSync(join(tmpdir(), 'maws-chrome-measure-'));
  const directory = join(root, 'chrome-project');
  mkdirSync(directory);
  const scenario = JSON.parse(readFileSync(join(REPO_ROOT, 'test/fixtures/panel/harness-sessions.json'), 'utf8'));
  scenario.projects[0].directory = directory;
  scenario.sessions.forEach((record: { directory: string; worktree: unknown }) => { record.directory = directory; record.worktree = null; });
  scenario.engine = [{ appSessionId: 'A', process: 'ready', engineState: 'idle', turn: null, pendingRequests: 0 }];
  expect(parseScenario(scenario).engine[0]?.cwd).toBe(directory);
  const source = join(root, 'scenario.json');
  writeFileSync(source, JSON.stringify(scenario));
  const plugins = [{ name: 'chrome-review', version: '1.0.0', description: 'Review the working narrative.' }];
  const market = scratchMarketplace(join(root, 'market'), { name: 'chrome-tools', plugins });
  const cli = writePluginCliStub(root, { marketplaces: [{ name: 'chrome-tools', source: 'directory', path: market, plugins }], installed: [{ id: 'chrome-review@chrome-tools', version: '1.0.0', scope: 'user', enabled: true, projectPath: null }], fail: {} });
  try {
    const maws = await launchMaws({ userData: root, env: { ...ENV, MAWS_SESSION_SOURCE: `stub:${source}`, MAWS_WIDGET_BACKEND: 'fixtures', MAWS_E2E_ENGINE_BIN: cli.bin } });
    try {
      const { page } = maws;
      await openSession(page);
      await expect.poll(async () => value(await invoke(page, 'engine.hostState', undefined)).state, { timeout: 20_000 }).toBe('ready');
      const documentArtifact = value(await invoke(page, 'artifacts.create', { kind: 'document', title: 'Chrome working notes' })).artifact;
      const deck = value(await invoke(page, 'artifacts.create', { kind: 'presentation', title: 'Chrome review deck' })).artifact;
      await page.waitForFunction(() => typeof (window as unknown as { __maws_presentations?: unknown }).__maws_presentations === 'object');
      await page.evaluate(async ([id, files]) => {
        const seam = (window as unknown as { __maws_presentations: { seed(id: string, files: Record<string, string>): Promise<unknown> } }).__maws_presentations;
        await seam.seed(id, files);
      }, [deck.id, DECK_FILES] as const);
      const capture = async (state: string, selectors: Record<string, string>) => {
        const geometry = await page.evaluate((selectors) => {
          const rectangle = (node: Element) => { const b = node.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height, bottom: b.bottom }; };
          const visible = (node: Element) => { const b = node.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(node).visibility !== 'hidden'; };
          const boxes = Object.fromEntries(Object.entries(selectors).map(([key, selector]) => [key, Array.from(document.querySelectorAll(selector)).filter(visible).map(rectangle)]));
          const main = document.querySelector('[data-region="main"]')!;
          const content = boxes.page?.[0] ?? boxes.stage?.[0] ?? boxes.firstPlugin?.[0] ?? null;
          return { window: { width: innerWidth, height: innerHeight }, main: rectangle(main), boxes, contentTopFromMain: content ? content.y - main.getBoundingClientRect().y : null,
            features: { sectionStrip: document.querySelectorAll('.doc-tabs').length, deckToolbarHost: document.querySelectorAll('[data-editor-toolbar]').length, notesDisclosure: document.querySelectorAll('[data-notes-disclosure]').length, liveScope: document.querySelectorAll('select[aria-label="Live session"]').length } };
        }, selectors);
        const name = `chrome-${state}-${geometry.window.width}x${geometry.window.height}`;
        await info.attach(`${name}.json`, { body: Buffer.from(JSON.stringify(geometry, null, 2)), contentType: 'application/json' });
        await shot(maws, info, `chrome-${state}`);
      };
      for (const { width, height } of SIZES) {
        await size(maws, width, height);
        const notes = await openArtifact(page, 'Chrome working notes', documentArtifact.id);
        await expect(notes.locator('.ds-doc .ProseMirror')).toBeVisible({ timeout: 15_000 });
        await capture('document-single-section', { header: '[data-region="main"] [data-editor-header]', sections: '.doc-tabs', toolbar: '.doc-toolbar', page: '.doc-page-frame', editor: '.ds-doc .ProseMirror' });
        const deckTab = await openArtifact(page, 'Chrome review deck', deck.id);
        await expect(deckTab.locator('[data-stage-slide]')).toBeVisible({ timeout: 15_000 });
        await capture('deck-default', { header: '[data-region="main"] [data-editor-header]', toolbar: '.deck-toolbar', stage: '.deck-stage', slide: '[data-stage-slide]', notes: '.deck-notes', notesField: '.deck-notes-field', filmstrip: '.deck-filmstrip' });
        const disclosure = deckTab.locator('[data-notes-disclosure]');
        if (await disclosure.count()) {
          await disclosure.click();
          await expect(deckTab.getByRole('textbox', { name: 'Speaker notes' })).toBeVisible();
          await capture('deck-notes-open', { toolbar: '.deck-toolbar', stage: '.deck-stage', notes: '.deck-notes', notesField: '.deck-notes-field' });
          await disclosure.click();
        }
        await sidebar(page).getByRole('button', { name: 'Customize', exact: true }).click();
        await page.getByRole('combobox', { name: 'Project', exact: true }).selectOption(await addressed(page, 'proj-harness')); // P5 O6 M2: the option's value is the project's address
        await expect(page.getByRole('combobox', { name: 'Live session', exact: true })).toBeVisible();
        await chooseCustomize(page, { view: 'My items', show: 'Plugins' }); // UX wave U11c: the sidebar opens All; the loaded line is Plugins'
        await expect(page.locator('[data-plugin-row="chrome-review@chrome-tools"]')).toBeVisible({ timeout: 15_000 });
        // UX wave U11c: the head's two rows (the view with the scopes; Show with the kind's tools) in place of the section
        // tabs and the embedded library's header
        await capture('customize-live-plugins', { header: '[data-region="page"] [data-customize-header]', viewRow: '[data-customize-header] [data-customize-row="view"]', showRow: '[data-customize-header] [data-customize-row="show"]', project: 'select[aria-label="Project"]', live: 'select[aria-label="Live session"]', loaded: '[data-plugins-loaded]', firstPlugin: '[data-plugin-row="chrome-review@chrome-tools"]' });
      }
      expect(maws.consoleErrors()).toEqual([]);
    } finally { await maws.cleanup(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// UX wave U11c (docs/doperpowers/plans/2026-11-14-ux-wave-U11c-customize.md, M5; renamed from "Chrome: live Customize
// keeps scopes on its two control rows and loaded feedback on the third"): the head's two rows, the view with the Project
// and Live session selects, then Show with the plugins' tools, each sharing its row; the loaded line under them; the
// same measures. And C6: an installed plugin whose directory record has an icon draws it as image data, one the
// directory does not list draws its tile. My items reads only the copy of the directory held (`catalog.pluginIcons`), so
// the copy is made first, as a visit to Discover makes it.
// eslint-disable-next-line no-empty-pattern -- this case owns its ready-session fixture launch
test('Chrome: live Customize keeps scopes on the head’s two rows and loaded feedback under them; an installed plugin draws its directory icon', async ({}, info) => {
  test.setTimeout(90_000);
  const root = mkdtempSync(join(tmpdir(), 'maws-customize-chrome-'));
  const directory = join(root, 'chrome-project');
  mkdirSync(directory);
  const scenario = JSON.parse(readFileSync(join(REPO_ROOT, 'test/fixtures/panel/harness-sessions.json'), 'utf8'));
  scenario.projects[0].directory = directory;
  scenario.sessions.forEach((record: { directory: string; worktree: unknown }) => { record.directory = directory; record.worktree = null; });
  scenario.engine = [{ appSessionId: 'A', process: 'ready', engineState: 'idle', turn: null, pendingRequests: 0 }];
  expect(parseScenario(scenario).engine[0]?.cwd).toBe(directory);
  const source = join(root, 'scenario.json');
  writeFileSync(source, JSON.stringify(scenario));
  const plugins = [{ name: 'chrome-review', version: '1.0.0', description: 'Review the working narrative.' }];
  const market = scratchMarketplace(join(root, 'market'), { name: 'chrome-tools', plugins });
  // C6: a plugin the recorded directory lists with an icon, installed from the seed marketplace that lists it, at the
  // seed's own repository (a marketplace of that name from anywhere else is one the person added, and draws no seed's icon)
  const official = [{ name: 'frontend-design', version: '1.0.0', description: 'A plugin the recorded directory lists with an icon.' }];
  const cli = writePluginCliStub(root, {
    marketplaces: [{ name: 'chrome-tools', source: 'directory', path: market, plugins }, { name: 'claude-plugins-official', source: 'github', repo: 'anthropics/claude-plugins-official', plugins: official }],
    installed: [{ id: 'chrome-review@chrome-tools', version: '1.0.0', scope: 'user', enabled: true, projectPath: null }, { id: 'frontend-design@claude-plugins-official', version: '1.0.0', scope: 'user', enabled: true, projectPath: null }],
    fail: {},
  });
  try {
    const maws = await launchMaws({ userData: root, env: { ...ENV, MAWS_SESSION_SOURCE: `stub:${source}`, MAWS_WIDGET_BACKEND: 'fixtures', MAWS_E2E_ENGINE_BIN: cli.bin, [CATALOG_FIXTURES_ENV]: join(REPO_ROOT, 'e2e/fixtures/catalog') } });
    try {
      const { page } = maws;
      await openSession(page);
      value(await invoke(page, 'catalog.refresh', {})); // the directory's copy held, from the recordings
      await sidebar(page).getByRole('button', { name: 'Customize', exact: true }).click();
      await page.getByRole('combobox', { name: 'Project', exact: true }).selectOption(await addressed(page, 'proj-harness')); // P5 O6 M2: the option's value is the project's address
      await chooseCustomize(page, { show: 'Plugins' }); // the sidebar opens All; the loaded line is Plugins'
      // UX wave U7b (O-40): Customize is a page; its name is the title bar's heading, and the content is measured against
      // the page's box. The word cut (W6): that heading is for a screen reader, drawn nowhere
      await expectDrawn(pageTitle(page).getByRole('heading', { level: 1, name: 'Customize', exact: true }), 'Customize draws its title');
      const header = customizeHead(page);
      const viewRow = header.locator('[data-customize-row="view"]');
      const showRow = header.locator('[data-customize-row="show"]');
      await expect(viewRow.getByRole('combobox', { name: 'Live session', exact: true })).toBeVisible();
      await expect(page.locator('[data-plugin-row="chrome-review@chrome-tools"]')).toBeVisible({ timeout: 15_000 });
      for (const { width, height } of SIZES) {
        await size(maws, width, height);
        await expect(header.getByRole('heading', { name: 'Customize', exact: true })).toHaveCount(0);
        const viewControls = await Promise.all([box(viewRow.getByRole('radiogroup', { name: 'Library', exact: true })), box(viewRow.getByRole('combobox', { name: 'Project', exact: true })), box(viewRow.getByRole('combobox', { name: 'Live session', exact: true }))]);
        const showControls = await Promise.all([box(showRow.getByRole('radiogroup', { name: 'Show', exact: true })), box(showRow.getByRole('searchbox', { name: 'Search plugins', exact: true }))]);
        for (const row of [viewControls, showControls]) {
          const centers = row.map((rect) => rect.y + rect.height / 2);
          expect(Math.max(...centers) - Math.min(...centers), 'scope controls share their earned row at desktop widths').toBeLessThanOrEqual(1);
        }
        await expect(header.getByRole('heading', { name: 'Plugins', exact: true })).toHaveCount(0);
        const loaded = await box(page.locator('[data-plugins-loaded]'));
        const content = await box(page.locator('[data-plugin-row="chrome-review@chrome-tools"]'));
        const pageBox = await box(pageRegion(page));
        const headBox = await box(header);
        expect(loaded.y).toBeGreaterThanOrEqual(headBox.y + headBox.height);
        expect(content.y).toBeGreaterThan(loaded.y + loaded.height);
        expect(await pageRegion(page).evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
        await info.attach(`customize-chrome-regression-${width}x${height}.json`, { body: Buffer.from(JSON.stringify({ window: { width, height }, page: pageBox, head: headBox, viewControls, showControls, loaded, firstPlugin: content, contentTopFromPage: content.y - pageBox.y }, null, 2)), contentType: 'application/json' });
        await shot(maws, info, 'customize-head-two-rows');
      }
      await test.step('C6: the directory’s icon on the plugin it lists, as image data; a tile on the one it does not', async () => {
        const listed = customizePage(page).locator('[data-plugin-row="frontend-design@claude-plugins-official"] [data-item-image]');
        await expect(listed).toHaveAttribute('data-item-image', 'icon', { timeout: 15_000 });
        await expect(listed.locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/);
        const unlisted = customizePage(page).locator('[data-plugin-row="chrome-review@chrome-tools"] [data-item-image]');
        await expect(unlisted).toHaveAttribute('data-item-image', 'tile');
        await expect(unlisted.locator('img')).toHaveCount(0);
      });
      expect(maws.consoleErrors()).toEqual([]);
    } finally { await maws.cleanup(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// UX wave U7b (O-40): Settings is no tab, so Diagnostics stands for the tab of no session; Settings adds no tab.
test('UX2: one chrome row and no reserved column for empty main or a tab of no session', async ({ maws }, info) => {
  const { page } = maws;
  await expectEmptyPane(main(page), { timeout: 15_000 }); // the word cut (W22): the area's name, not a drawn sentence
  for (const { width, height } of SIZES) {
    await size(maws, width, height);
    await singleChromeRow(page);
    await noReservedPanel(page);
    await shot(maws, info, 'empty');
    await settingsAddsNoTab(maws);
    await menu(maws.app, 'diagnostics.open');
    await expect(page.locator('[data-chrome-tabs]').getByRole('tab', { name: 'Diagnostics', exact: true })).toHaveAttribute('aria-selected', 'true');
    await singleChromeRow(page);
    await noReservedPanel(page);
    await shot(maws, info, 'diagnostics');
    await menu(maws.app, 'tab.close');
    await expectEmptyPane(main(page)); // the word cut (W22)
  }
  expect(maws.consoleErrors()).toEqual([]);
});

// UX wave U8b (A1, A3, A11; its execution document, docs/doperpowers/plans/2026-11-12-ux-wave-U8b-column-and-tabs.md,
// M2 to M4 and "Proof that an executor does not run", the `layout` row), its cards as the right sidebar's design of
// 2026-12-23 has them: a session at rest that made nothing has Now, Environment and, its context reported, Context, the
// last two folded and each saying its fact in its heading; Artifacts is an entry of "More surfaces". Beside a tool that
// leaves the chat no room for them the cards are one line over it. Every tool opened beside the chat is a tab of one
// strip, one tab in view, the others kept as they were left; "Move below" in a tab's menu makes a second group under a
// bar; a relaunch brings back the same tabs, the two groups with the tab in view of each, the bar's share and the cards'
// folds, and hiding the column then showing it again restores both groups. Two launches over one profile, over the
// scenario with A's context reported.
// eslint-disable-next-line no-empty-pattern -- this case owns its two launches over one profile
test('U8b: the cards of a session at rest, Artifacts in More surfaces; tools are tabs with one in view; Move below makes two groups; a relaunch restores tabs, groups, share and folds', async ({}, info) => {
  test.setTimeout(180_000);
  const root = mkdtempSync(join(tmpdir(), 'maws-ux2-tabs-'));
  const scenario = JSON.parse(readFileSync(join(REPO_ROOT, 'test/fixtures/panel/harness-sessions.json'), 'utf8')) as { digests: { appSessionId: string; context: unknown }[] };
  scenario.digests.find((digest) => digest.appSessionId === 'A')!.context = { totalTokens: 70_000, maxTokens: 200_000, percent: 35, autoCompactThreshold: null };
  const source = join(root, 'scenario.json');
  writeFileSync(source, JSON.stringify(scenario));
  const env = { ...ENV, MAWS_SESSION_SOURCE: `stub:${source}` };
  try {
    const first = await launchMaws({ userData: root, env });
    let before = { upper: [] as string[], lower: [] as string[], groups: null as unknown, share: '' };
    try {
      const maws = first;
      const { page } = maws;
      await size(maws, 1280, 820);
      await openSession(page);
      const cards = main(page).getByRole('complementary', { name: 'Session cards' });
      await expect(cards).toBeVisible();
      // A1: what the session has, in order; nothing runs, waits or is broken and nothing was made, so none of those cards
      // is drawn. Folded, each says its fact in its heading
      await expect.poll(() => cardTitles(sessionCards(page)), { message: 'a card for what there is, and no other' }).toEqual(['Now', 'Environment', 'Context']);
      for (const [title, says] of [['Environment', 'This Mac · Not a git repository'], ['Context', '35% of 200k · last']] as const) {
        await expect(cardFold(sessionCard(page, title)), `${title} folded at first`).toHaveAttribute('aria-expanded', 'false');
        await expect(cardHeading(sessionCard(page, title)), `${title} says its fact folded`).toHaveText(says);
      }
      // A3: Artifacts is an entry of the title bar's "More surfaces"
      await surfaces(page).getByRole('button', { name: 'More surfaces', exact: true }).click();
      await expect(page.getByRole('menuitem', { name: 'Artifacts', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menuitem', { name: 'Artifacts', exact: true })).toHaveCount(0);
      for (const { width, height } of SIZES) {
        await size(maws, width, height);
        await shot(maws, info, 'session-cards');
      }
      // The approved expanded state uses the real session and git reads, not screenshot-only data.
      await expect.poll(async () => value(await invoke(page, 'engine.hostState', undefined)).state, { timeout: 20_000 }).toBe('ready');
      const environment = await unfoldSessionCard(page, 'Environment');
      const context = await unfoldSessionCard(page, 'Context');
      await expect(environment).toContainText('/tmp/maws-harness/a');
      await expect(environment.getByText('…', { exact: true })).toHaveCount(0); // git watch has answered
      await expect(context).toContainText('70,000 of 200,000 tokens');
      await expect(context.getByRole('button', { name: 'Details…', exact: true })).toBeVisible();
      for (const { width, height } of SIZES) {
        await size(maws, width, height);
        await shot(maws, info, 'session-cards-expanded');
      }
      // the folds the relaunch must bring back: Environment folded, Context open (`cards.open`)
      await cardFold(sessionCard(page, 'Environment')).click();
      await expect(cardFold(sessionCard(page, 'Environment'))).toHaveAttribute('aria-expanded', 'false');
      await expect.poll(() => layout(page, 'cards.open'), { message: 'the folds are stored' }).toEqual({ version: 1, open: ['context'] });

      // A11's first half: Review, a terminal and Session info are three tabs of one strip, one tool in view at a time
      await size(maws, 1280, 820);
      await openSurface(page, 'Review');
      await expect.poll(() => stack(page)).toEqual(['review']);
      // the cards do not go: with no room for a chat, the cards and Review, one line over Review stands for them
      await expect(cardsLine(page)).toHaveCount(1);
      await expect(sessionCards(page)).toHaveCount(0);
      const wide = (await box(panel(page))).width;
      await openSurface(page, 'Terminal');
      await expect.poll(() => stack(page), { message: 'the terminal in place of Review, which stays a tab' }).toEqual(['terminal']);
      await expect(surface(page, 'terminal').locator('[data-terminal-id]')).toBeVisible({ timeout: 15_000 });
      const terminalId = await surface(page, 'terminal').locator('[data-terminal-id]').getAttribute('data-terminal-id');
      expect((await box(panel(page))).width, 'a terminal earns the wide column, as Review does (UX wave U8b, Addendum 6)').toBe(wide);
      await expect(surface(page, 'terminal').getByRole('tablist'), 'a terminal draws no strip of its own').toHaveCount(0);
      await openSurface(page, 'Session info');
      await expect.poll(() => stack(page), { message: 'one tool in view' }).toEqual(['session-info']);
      expect((await box(panel(page))).width, 'Session info the narrow one').toBeLessThan(wide);
      await expect(sideColumn(page).locator('section[data-side-group]'), 'one group').toHaveCount(1);
      await expect.poll(() => tabTitles(page, 'upper'), { message: 'three tabs in the order they were opened' }).toEqual(['Review', 'Terminal', 'Session info']);
      await expect(sideColumn(page).getByRole('tab', { selected: true })).toHaveAccessibleName('Session info');
      await expect(sideGroup(page, 'upper').locator('[data-side-strip]').getByRole('button', { name: 'Hide side column', exact: true })).toBeVisible();
      // a tab chosen comes into view as it was left: the same terminal
      await sideTab(sideColumn(page), /^Terminal/).click();
      await expect.poll(() => stack(page)).toEqual(['terminal']);
      await expect(surface(page, 'terminal').locator('[data-terminal-id]'), 'the terminal kept while it was not in view').toHaveAttribute('data-terminal-id', terminalId!);

      // M3: "Move below" on Review (a tab not in view) splits the column; the upper group keeps the terminal in view and
      // Review comes into view in the lower one, the bar between them in place of a gap
      await moveSideTab(page, 'Review', 'below');
      await expect.poll(() => stack(page), { message: 'two groups, a tab in view in each' }).toEqual(['terminal', 'review']);
      await expect.poll(() => tabTitles(page, 'upper')).toEqual(['Terminal', 'Session info']);
      expect(await tabTitles(page, 'lower')).toEqual(['Review']);
      await expect(sideGroup(page, 'upper')).toHaveAttribute('aria-label', 'Terminal');
      await expect(sideGroup(page, 'lower')).toHaveAttribute('aria-label', 'Review');
      await expect(sideGroup(page, 'lower').getByRole('button', { name: 'Hide side column', exact: true }), 'the region’s controls stay on the first strip').toHaveCount(0);
      const bar = sideColumn(page).getByRole('separator', { name: 'Resize groups', exact: true });
      await expect(bar).toHaveAttribute('aria-orientation', 'horizontal');
      const [upperBox, barBox, lowerBox] = [await box(sideGroup(page, 'upper')), await box(bar), await box(sideGroup(page, 'lower'))];
      expect(Math.abs(barBox.y - (upperBox.y + upperBox.height)), 'the bar starts where the upper group ends').toBeLessThanOrEqual(1);
      expect(Math.abs(lowerBox.y - (barBox.y + barBox.height)), 'the lower group starts where the bar ends: no other gap').toBeLessThanOrEqual(1);
      expect((await box(panel(page))).width, 'Review in view below keeps the column wide').toBe(wide);
      // a tab of the lower group offers "Move above" and not "Move below"
      await sideTab(sideGroup(page, 'lower'), 'Review').click({ button: 'right' });
      await expect(page.getByRole('menuitem', { name: 'Move above', exact: true })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Move below', exact: true })).toHaveCount(0);
      await page.keyboard.press('Escape');
      // The menu closed hands the keyboard back to the tab it was opened on, in a task after the close; so the scene waits
      // for that before it takes the keyboard to the bar, or the hand-back lands between the bar's focus and the keys
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(sideTab(sideGroup(page, 'lower'), 'Review'), 'the closed menu hands the keyboard back to its tab').toBeFocused();
      // the bar from the keyboard: the lower group grows by three steps
      const evenShare = Number(await bar.getAttribute('aria-valuenow'));
      await bar.focus();
      await expect(bar).toBeFocused();
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp');
      await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow')), { message: 'the lower group’s share grew' }).toBeGreaterThan(evenShare);
      for (const { width, height } of SIZES) {
        await size(maws, width, height);
        await shot(maws, info, 'two-groups');
      }
      await size(maws, 1280, 820);
      const scope = await addressed(page, 'A');
      const reviewTab = await sideGroup(page, 'lower').locator('[data-tab-id]').first().getAttribute('data-tab-id');
      const storedLower = async () => ((await layout(page, 'panelTools.groups')) as { lower: Record<string, { tabs: string[]; share: number } | undefined> }).lower[scope];
      await expect.poll(async () => (await storedLower())?.share ?? 0, { message: 'the moved share is stored' }).toBeGreaterThan(0.5);
      expect((await storedLower())?.tabs, 'the lower group stored with its tab').toEqual([reviewTab]);
      await expect.poll(async () => ((await layout(page, 'panelTools.surfaces')) as { stacks: Record<string, string[]> }).stacks[scope]?.length, { message: 'both tabs in view are stored' }).toBe(2);
      before = { upper: await tabTitles(page, 'upper'), lower: await tabTitles(page, 'lower'), groups: await layout(page, 'panelTools.groups'), share: (await bar.getAttribute('aria-valuenow'))! };
      expect(maws.consoleErrors()).toEqual([]);
    } finally {
      await first.cleanup(); // the quit
    }

    const second = await launchMaws({ userData: root, env });
    try {
      const maws = second;
      const { page } = maws;
      await size(maws, 1280, 820);
      await expect(page.locator('[data-chrome-tabs]').getByRole('tab', { name: 'Harness A', exact: true })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
      await expect.poll(() => stack(page), { message: 'both groups back, each with its tab in view', timeout: 15_000 }).toEqual(['terminal', 'review']);
      expect(await tabTitles(page, 'upper'), 'the same tabs above').toEqual(before.upper);
      expect(await tabTitles(page, 'lower'), 'the same tabs below').toEqual(before.lower);
      await expect(sideColumn(page).getByRole('separator', { name: 'Resize groups', exact: true }), 'the bar’s share as it was left').toHaveAttribute('aria-valuenow', before.share);
      expect(await layout(page, 'panelTools.groups'), 'hydration rewrote no group').toEqual(before.groups);
      // hiding the column shows the cards with their folds as they were left
      await hideSurface(page, 'Terminal');
      await expect.poll(() => stack(page)).toEqual([]);
      await expect(main(page).getByRole('complementary', { name: 'Session cards' })).toBeVisible();
      for (const [title, open] of [['Environment', 'false'], ['Context', 'true']] as const) {
        await expect(cardFold(sessionCard(page, title)), `${title} as it was left`).toHaveAttribute('aria-expanded', open);
      }
      // and the terminal's icon shows the column again with both groups and both tabs in view
      await openSurface(page, 'Terminal');
      await expect.poll(() => stack(page), { message: 'hide then show restores both groups' }).toEqual(['terminal', 'review']);
      expect(await tabTitles(page, 'upper')).toEqual(before.upper);
      expect(await tabTitles(page, 'lower')).toEqual(before.lower);
      await shot(maws, info, 'two-groups-relaunched');
      expect(maws.consoleErrors()).toEqual([]);
    } finally {
      await second.cleanup();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// An icon tab's tip, on pointing at it, reads its title, which is its name (board ticket 815: a Tip, no system title).
async function iconTipReadsName(page: Page): Promise<void> {
  const icon = sideGroup(page, 'upper').locator('[data-side-strip] [data-tab-id][data-tab-shape="icon"] [role="tab"]').first();
  const name = (await icon.getAttribute('aria-label'))!;
  await icon.hover();
  await expect(page.getByRole('tooltip'), 'an icon’s tip is its title').toHaveText(name);
  // the pointer leaves for the main area along a path, as a hand moves it. Radix keeps a tip open while the pointer may be
  // crossing into it, and closes it on the first pointermove outside that path's area, a document listener it adds only
  // after the trigger's pointerleave has rendered: a one-step jump's single move has passed by then, so the tip would
  // wait for the next move (the window's corner was worse: the title bar's drag region, where the page hears no move)
  const away = await box(main(page));
  await page.mouse.move(away.x + away.width / 2, away.y + away.height / 2, { steps: 12 });
  await expect(page.getByRole('tooltip').filter({ hasText: name }), 'the icon’s tip closed').toHaveCount(0);
}

// UX wave U8b (M2, decision 5: the owner's "Shrink to icons" of 2026-11-12; `fitTabs` in panel/TabStrip.tsx): while a
// strip's tabs do not fit, the tabs not in view stand as their icons alone (28 px, the title as tooltip and name), the
// rightmost first; only once every one of them is an icon is the tab in view cut, down to 72 px. Five tools (two
// terminals among them: a second terminal is a second tab of the strip) with Session info in view, so at the narrow
// automatic 360 px (a terminal in view would make the column wide, Addendum 6), then at the column's minimum and at its
// maximum.
test('U8b: a narrow strip shrinks the tabs not in view to icons, the rightmost first, then cuts the tab in view; two terminals are two tabs', async ({ maws }, info) => {
  test.setTimeout(120_000);
  const { page } = maws;
  await size(maws, 1280, 820);
  await openSession(page);
  await openSurface(page, 'Terminal');
  await expect(surface(page, 'terminal').locator('[data-terminal-id]')).toBeVisible({ timeout: 15_000 });
  const firstTerminal = await surface(page, 'terminal').locator('[data-terminal-id]').getAttribute('data-terminal-id');
  const firstTab = await sideGroup(page, 'upper').locator('[data-tab-id]').first().getAttribute('data-tab-id');
  for (const tool of ['Session info', 'Background', 'Agents', 'Terminal']) { // the word cut (T152, T153): the tools' titles
    await sideGroup(page, 'upper').getByRole('button', { name: 'Add a tool', exact: true }).click();
    await page.getByRole('menuitem', { name: tool, exact: true }).click();
    await expect(sideColumn(page).getByRole('tab', { selected: true }), `${tool} from "+" comes into view`).toHaveAccessibleName(tool === 'Terminal' ? /^Terminal/ : tool);
  }
  // a second terminal is a second tab of the strip, its own process; the first is kept and comes back as it was left. Two
  // tabs of one tool are told apart by a number (session tabs, 2026-12-22)
  await expect.poll(() => tabTitles(page, 'upper')).toEqual(['Terminal 1', 'Session info', 'Background', 'Agents', 'Terminal 2']);
  await expect(surface(page, 'terminal').locator('[data-terminal-id]')).toBeVisible({ timeout: 15_000 });
  await expect(surface(page, 'terminal').locator('[data-terminal-id]')).not.toHaveAttribute('data-terminal-id', firstTerminal!);
  await expect(page.getByRole('tablist', { name: 'terminal tabs' }), 'no strip inside a terminal').toHaveCount(0);
  await sideGroup(page, 'upper').locator(`[data-tab-id="${firstTab}"] [role="tab"]`).click();
  await expect(surface(page, 'terminal').locator('[data-terminal-id]')).toHaveAttribute('data-terminal-id', firstTerminal!);
  // a tab in the middle in view, so tabs stand on both sides of it
  await sideTab(sideColumn(page), 'Session info').click();
  await expect.poll(() => stack(page)).toEqual(['session-info']);

  const resizer = panel(page).getByRole('separator', { name: 'Resize right panel', exact: true });
  await expect(resizer, 'a narrow tool’s automatic width').toHaveAttribute('aria-valuenow', '360');
  const automatic = await fittedStrip(page, 'at 360 px');
  test.info().annotations.push({ type: 'strip at 360 px', description: JSON.stringify(automatic) });
  expect(automatic.filter((tab) => tab.shape === 'icon').length, 'five tabs do not fit 360 px whole: some are icons').toBeGreaterThan(0);
  await iconTipReadsName(page);
  await shot(maws, info, 'strip-narrow');

  await resizer.focus();
  await page.keyboard.press('Home');
  await expect(resizer).toHaveAttribute('aria-valuenow', '280');
  const least = await fittedStrip(page, 'at 280 px');
  test.info().annotations.push({ type: 'strip at 280 px', description: JSON.stringify(least) });
  expect(least.map((tab) => tab.shape), 'at the minimum every tab not in view is an icon and the tab in view is cut').toEqual(['icon', 'cut', 'icon', 'icon', 'icon']);
  await shot(maws, info, 'strip-least');

  await page.keyboard.press('End');
  await expect.poll(async () => Number(await resizer.getAttribute('aria-valuenow'))).toBeGreaterThan(360);
  const most = await fittedStrip(page, 'at the maximum');
  test.info().annotations.push({ type: 'strip at the maximum', description: JSON.stringify(most) });
  expect(most.filter((tab) => tab.shape === 'icon').length, 'a wider strip has no more icons').toBeLessThanOrEqual(automatic.filter((tab) => tab.shape === 'icon').length);
  expect(most.find((tab) => tab.selected)?.shape).toBe('whole');
  expect(maws.consoleErrors()).toEqual([]);
});

// UX wave U8b (A5; M1, decision 3; X-165): two remembered widths. Review, Files, the browser and a terminal (Addendum 6)
// open at 60 % of the room right of the sidebar, any other tool at 360 px; a drag moves only the width in use, and a reset (Enter) makes it
// automatic again, writing F's 380 to `regions.panel.width`.
test('U8b (A5): the side column remembers a reading tool’s width and any other tool’s apart', async ({ maws }) => {
  const { page } = maws;
  await size(maws, 1512, 982);
  await openSession(page);
  const resizer = panel(page).getByRole('separator', { name: 'Resize right panel', exact: true });
  const width = async () => Number(await resizer.getAttribute('aria-valuenow'));
  await openSurface(page, 'Review');
  const room = (await page.evaluate(() => innerWidth)) - Math.round((await box(sidebar(page))).width);
  await expect.poll(width, { message: 'Review opens at 60 % of the room' }).toBe(Math.round(room * 0.6));
  expect(Math.round((await box(panel(page))).width)).toBe(Math.round(room * 0.6));
  await expect.poll(() => layout(page, 'panelTools.widths'), { message: 'a fresh profile: both widths automatic' }).toEqual({ version: 1, wide: null, narrow: null });

  await dragBy(page, resizer, (await width()) - 820); // Review dragged wider
  await expect(resizer).toHaveAttribute('aria-valuenow', '820');
  await expect.poll(() => layout(page, 'panelTools.widths')).toEqual({ version: 1, wide: 820, narrow: null });

  // Files is a reading tool: the same wide width. Its refresh lives beside the root, without a toolbar of its own.
  await openSurface(page, 'Files');
  await expect(resizer).toHaveAttribute('aria-valuenow', '820');
  const files = surface(page, 'files');
  const root = files.getByRole('treeitem').first();
  await expect(root).toHaveAttribute('aria-expanded', 'true');
  const refreshBox = await box(files.getByRole('button', { name: 'Refresh', exact: true }));
  const rootBox = await box(root);
  expect(refreshBox.y, 'Files refresh lives beside the root, without its own toolbar').toBe(rootBox.y);
  expect(refreshBox.y + refreshBox.height).toBeLessThanOrEqual(rootBox.y + rootBox.height);

  await openSurface(page, 'Background');
  await expect(resizer, 'any other tool opens at 360 px').toHaveAttribute('aria-valuenow', '360');
  expect(Math.round((await box(panel(page))).width)).toBe(360);
  await dragBy(page, resizer, 360 - 400);
  await expect(resizer).toHaveAttribute('aria-valuenow', '400');
  await expect.poll(() => layout(page, 'panelTools.widths'), { message: 'the drag moved the narrow width alone' }).toEqual({ version: 1, wide: 820, narrow: 400 });

  await openSurface(page, 'Review');
  await expect(resizer, 'Review as wide as it was left').toHaveAttribute('aria-valuenow', '820');
  await openSurface(page, 'Background');
  await expect(resizer, 'Background at 400 the next time').toHaveAttribute('aria-valuenow', '400');

  // Ticket 1188: a show hands the keyboard to the tool two frames later unless a key or pointer press comes first
  // (`focusShown`, panel/SurfaceRow.tsx), and `focus()` is neither, so the resizer is focused once the hand-over has landed.
  await expect.poll(() => surface(page, 'background').evaluate((element) => element.contains(document.activeElement)), { message: 'the show handed Background the keyboard' }).toBe(true);
  await resizer.focus();
  await expect(resizer).toBeFocused();
  await page.keyboard.press('Enter'); // the reset: automatic again
  await expect(resizer).toHaveAttribute('aria-valuenow', '360');
  await expect.poll(() => layout(page, 'panelTools.widths')).toEqual({ version: 1, wide: 820, narrow: null });
  expect(((await layout(page, 'regions')) as { panel: { width: number } }).panel.width, 'F reads its automatic width').toBe(380);
  await openSurface(page, 'Review');
  await expect(resizer, 'the reset left the wide width alone').toHaveAttribute('aria-valuenow', '820');
  expect(maws.consoleErrors()).toEqual([]);
});

// The overflow tool's icon: pinned to the toolbar it stays in the row. UX wave U8b (M2, decision 8): a click on the icon
// of the tool in view hides the side column and closes nothing (its tab and instance stay); its context menu reads
// "Hide surface" then, and nothing in its place otherwise (the word cut, P9: a press on the icon opens it).
test('UX2 → U8b: an overflow tool’s icon pins to the toolbar; the icon of the tool in view hides the column and closes nothing', async ({ maws }, info) => {
  const { page } = maws;
  await size(maws, 1512, 982); // room for the chrome to keep the pinned icon
  await openSession(page);
  const scope = await addressed(page, 'A');
  await surfaces(page).getByRole('button', { name: 'More surfaces', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Session info', exact: true })).toBeVisible();
  await shot(maws, info, 'overflow-menu');
  await page.getByRole('menuitem', { name: 'Session info', exact: true }).click();
  await expect.poll(() => stack(page)).toEqual(['session-info']);
  const tabId = await sideGroup(page, 'upper').locator('[data-tab-id]').first().getAttribute('data-tab-id');
  const infoIcon = surfaces(page).getByRole('button', { name: 'Session info', exact: true });
  await infoIcon.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Hide surface', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Pin to toolbar', exact: true }).click();
  await infoIcon.click(); // the icon of the tool in view: the column hides, the tab stays
  await expect.poll(() => stack(page)).toEqual([]);
  await expect(main(page).getByRole('complementary', { name: 'Session cards' }), 'the cards stand with the column hidden').toBeVisible();
  await expect(infoIcon).toBeVisible();
  await expect(infoIcon).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => layout(page, 'panelTools.surfaces')).toMatchObject({ pinnedTools: ['session-info'], stacks: { [scope]: [] } });
  await infoIcon.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Unpin from toolbar', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Hide surface', exact: true }), 'not in view: nothing to hide').toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Open surface', exact: true }), 'the word cut (P9): the icon itself opens it').toHaveCount(0);
  await page.keyboard.press('Escape');
  await infoIcon.click(); // the icon of a tool not in view opens it
  await expect.poll(() => stack(page)).toEqual(['session-info']);
  await expect(sideGroup(page, 'upper').locator('[data-tab-id]'), 'the same tab, nothing closed').toHaveAttribute('data-tab-id', tabId!);
  await infoIcon.click();
  await expect.poll(() => stack(page)).toEqual([]);
  await page.reload();
  await expect(infoIcon).toBeVisible({ timeout: 15_000 });
  await expect(infoIcon).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => stack(page)).toEqual([]);
  await infoIcon.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Unpin from toolbar', exact: true }).click();
  await expect(infoIcon, 'an unpinned overflow tool not in view leaves the icon row').toHaveCount(0);
  expect(maws.consoleErrors()).toEqual([]);
});

test('UX2: at 900 the sidebar yields; at 620 a surface is a dismissible sheet', async ({ maws }, info) => {
  const { page } = maws;
  await size(maws, 1280, 820);
  await openSession(page);
  await openSurface(page, 'Files');
  await expect(surface(page, 'files')).toBeVisible();
  await expect.poll(() => layout(page, 'panelTools.surfaces')).toMatchObject({ stacks: { [await addressed(page, 'A')]: [expect.any(String)] } });
  const remembered = await layout(page, 'regions');
  await size(maws, 900, 820);
  await expect(sidebar(page)).toHaveJSProperty('inert', true);
  expect((await box(sidebar(page))).width).toBe(0);
  const beforeOverlay = await box(main(page));
  const beside = await box(panel(page));
  expect(beforeOverlay.width).toBeGreaterThan(0);
  expect(Math.round(beforeOverlay.x + beforeOverlay.width)).toBe(Math.round(beside.x));
  expect(Math.round(beside.x + beside.width)).toBe(900);
  await expect(page.getByRole('banner').getByRole('button', { name: /^Overview/ })).toBeVisible();
  await shot(maws, info, 'narrow-sidebar-yields');
  await page.getByRole('banner').getByRole('button', { name: 'Toggle sidebar', exact: true }).click();
  await expect(sidebar(page)).toHaveJSProperty('inert', false);
  await expect(page.getByRole('button', { name: 'Close sidebar overlay', exact: true })).toBeVisible();
  expect((await box(main(page))).width, 'the temporary sidebar overlays without squeezing main').toBe(beforeOverlay.width);
  await expect(page.getByRole('button', { name: 'Close sidebar overlay', exact: true })).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await shot(maws, info, 'narrow-sidebar-overlay');
  const search = sidebar(page).getByRole('searchbox');
  await search.fill('Harness');
  await page.keyboard.press('Escape');
  await expect(search, 'clear the filter before leaving the overlay').toBeFocused();
  await expect(search).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(sidebar(page)).toHaveJSProperty('inert', true);

  await size(maws, 620, 820);
  await expect(sidebar(page)).toHaveJSProperty('inert', true);
  await expect(main(page)).toHaveJSProperty('inert', true); // the sheet owns input; covered content must not take focus
  const sheet = await box(panel(page));
  const under = await box(main(page));
  expect(under.width, 'a sheet overlays rather than reserving a side column').toBe(620);
  expect(sheet.x).toBeGreaterThan(under.x);
  expect(sheet.x).toBeLessThan(under.x + under.width);
  expect(Math.round(sheet.x + sheet.width)).toBe(620);
  await expect(panel(page)).toHaveCSS('position', 'absolute');
  await shot(maws, info, 'narrow-surface-sheet');
  expect(await layout(page, 'regions'), 'narrow rendering never changes remembered widths or collapse preferences').toEqual(remembered);
  await size(maws, 1512, 982);
  await expect(sidebar(page)).toHaveJSProperty('inert', false);
  expect((await box(sidebar(page))).width).toBe(240);
  await expect(panel(page)).toHaveCSS('position', 'relative');
  expect(await layout(page, 'regions')).toEqual(remembered);
  await size(maws, 620, 820);
  // Native resize completion is not the sheet's React commit or its keyboard-focus boundary.
  await expect(page.getByRole('button', { name: 'Close surface sheet', exact: true })).toBeVisible();
  await expect(panel(page)).toHaveCSS('position', 'absolute');
  await expect(main(page)).toHaveJSProperty('inert', true);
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
  expect((await box(main(page))).width).toBe(620);
  await shot(maws, info, 'narrow-sheet-dismissed');
  await size(maws, 900, 820);
  await expect(sidebar(page)).toHaveJSProperty('inert', false);
  expect((await box(sidebar(page))).width).toBe(240);
  expect(maws.consoleErrors()).toEqual([]);
});

const DECK_FILES = {
  'project/deck.json': JSON.stringify({ v: 4, createdOnFiles: { v: 1, at: '2026-10-24T09:00:00Z' }, lists: 'css', title: 'UX2 review', cover: 'cover', order: ['cover', 'next'], sections: {}, faces: {}, designSystems: [] }),
  'project/slides/cover.html': '<section id="cover" style="background:#ffffff;padding:128px;display:flex;flex-direction:column;justify-content:flex-end"><h1 id="title" style="font-size:96px">Main is the main thing</h1><p id="sub" style="font-size:40px">UX2 layout review</p></section>',
  'project/slides/next.html': '<section id="next" style="background:#ffffff;padding:128px"><h2 id="heading" style="font-size:72px">Space earned by content</h2></section>',
};

async function openArtifact(page: Page, title: string, id: string): Promise<Locator> {
  await sidebar(page).getByRole('button', { name: 'Artifacts', exact: true }).click();
  await page.locator('[data-library]').getByRole('article', { name: title, exact: true }).click({ timeout: 15_000 });
  return main(page).locator(`[data-artifact-tab="${id}"]`);
}

async function deckFilmstripPlacement(deck: Locator, horizontal: boolean): Promise<void> {
  const filmstrip = deck.locator('.deck-filmstrip');
  const stage = deck.locator('.deck-stage');
  await expect(filmstrip).toHaveAttribute('data-direction', horizontal ? 'horizontal' : 'vertical');
  // Check the rendered boxes, not just orientation state: the filmstrip is wrapped in a display:contents scope.
  await expect.poll(async () => {
    const [stripBox, stageBox] = await Promise.all([box(filmstrip), box(stage)]);
    return horizontal ? stripBox.y - (stageBox.y + stageBox.height) : stageBox.x - (stripBox.x + stripBox.width);
  }, { message: horizontal ? 'the horizontal filmstrip sits below the stage' : 'the vertical filmstrip sits left of the stage' }).toBeGreaterThanOrEqual(0);
}

async function deckToolbarPlacement(deck: Locator): Promise<void> {
  const toolbar = deck.getByRole('toolbar', { name: 'Deck', exact: true });
  await expect(toolbar.getByRole('button', { name: 'Arrange', exact: true })).toBeVisible();
  await expect.poll(() => toolbar.evaluate((bar) => {
    const row = bar.getBoundingClientRect();
    const controls = Array.from(bar.querySelectorAll('button, select')).map((control) => control.getBoundingClientRect()).filter((rect) => rect.width > 0 && rect.height > 0);
    const height = Math.max(...controls.map((rect) => rect.height));
    return {
      oneRow: Math.max(...controls.map((rect) => rect.bottom)) - Math.min(...controls.map((rect) => rect.top)) <= height + 1,
      inside: controls.every((rect) => rect.left >= row.left - 1 && rect.right <= row.right + 1),
    };
  }), { message: 'every deck toolbar control fits one row without overflowing' }).toEqual({ oneRow: true, inside: true });
  const zoom = toolbar.getByRole('group', { name: 'Zoom controls', exact: true });
  await expect(zoom.locator('button, select')).toHaveCount(3);
  const [out, fit, plus, group, row] = await Promise.all([
    box(zoom.getByRole('button', { name: 'Zoom out', exact: true })),
    box(zoom.getByRole('combobox', { name: 'Zoom', exact: true })),
    box(zoom.getByRole('button', { name: 'Zoom in', exact: true })),
    box(zoom), box(toolbar),
  ]);
  expect(out.x + out.width, 'minus precedes Fit in the same group').toBeLessThanOrEqual(fit.x);
  expect(fit.x + fit.width, 'Fit precedes plus in the same group').toBeLessThanOrEqual(plus.x);
  expect(Math.abs(out.y + out.height / 2 - (plus.y + plus.height / 2)), 'minus and plus share a row').toBeLessThan(1);
  expect(plus.x + plus.width).toBeLessThanOrEqual(group.x + group.width + 1);
  expect(row.x + row.width - (group.x + group.width), 'the zoom group stays at the toolbar’s right inset').toBeGreaterThanOrEqual(0);
  expect(row.x + row.width - (group.x + group.width)).toBeLessThanOrEqual(12);
  const names = ['Undo', 'Redo', 'Insert', 'Text style', 'Arrange'];
  const x = await Promise.all(names.map(async (name) => (await box(toolbar.getByRole('button', { name, exact: true }))).x));
  expect(x, 'undo/redo stay left, followed by Insert, Text style and Arrange').toEqual([...x].sort((a, b) => a - b));
}

test('UX2: real Library document and deck editors use main without an empty panel', async ({ maws }, info) => {
  test.setTimeout(120_000);
  const { page } = maws;
  await size(maws, 1280, 820);
  await openSession(page);
  await expect.poll(async () => value(await invoke(page, 'engine.hostState', undefined)).state, { timeout: 20_000 }).toBe('ready');
  const document = value(await invoke(page, 'artifacts.create', { kind: 'document', title: 'UX2 working notes' })).artifact;
  const deck = value(await invoke(page, 'artifacts.create', { kind: 'presentation', title: 'UX2 review' })).artifact;
  // Same product publish seam as presentations.spec.ts: it authors host-backed files, not a fake editor or DOM.
  await page.waitForFunction(() => typeof (window as unknown as { __maws_presentations?: unknown }).__maws_presentations === 'object');
  await page.evaluate(async ([id, files]) => {
    const seam = (window as unknown as { __maws_presentations: { seed(id: string, files: Record<string, string>): Promise<unknown> } }).__maws_presentations;
    await seam.seed(id, files);
  }, [deck.id, DECK_FILES] as const);
  const notes = await openArtifact(page, 'UX2 working notes', document.id);
  const editor = notes.locator('.ds-doc .ProseMirror');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.insertText('The main area is the main thing.');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Tools appear only when they earn their space. Session surfaces stack beside the work; document tools stay with the document.');
  // document.spec.ts's durability barrier: the saved label deliberately delays Saving…, so it is not an ack barrier.
  await expect.poll(() => editor.evaluate((el) => {
    const live = (el as HTMLElement & { editor?: { extensionManager: { extensions: Array<{ name: string; options: { hold?: { base: { state(): { unsaved: number } } } } }> } } }).editor;
    return live?.extensionManager.extensions.find((extension) => extension.name === 'collaboration')?.options.hold?.base.state().unsaved ?? -1;
  }), { message: 'the host acknowledged the document fixture' }).toBe(0);
  // Opened in the session's space, the document has the session's cards at its side, as the chat does. The person closes
  // the right side by the cards' own icon, and the editors below have the whole main area.
  await expect(sessionCards(page), 'the session’s cards stand beside its document').toBeVisible();
  await hideSurfaces(page);
  for (const { width, height } of SIZES) {
    await size(maws, width, height);
    const documentTab = await openArtifact(page, 'UX2 working notes', document.id);
    await expect(documentTab.locator('.ds-doc .ProseMirror')).toContainText('The main area is the main thing.');
    const documentTools = documentTab.getByRole('toolbar', { name: 'Formatting', exact: true });
    await expect(documentTab.locator('.doc-tabs')).toHaveCount(0);
    const singlePage = await box(documentTab.locator('.doc-page-frame'));
    await documentTools.getByRole('button', { name: 'Insert', exact: true }).click();
    await page.getByRole('menuitem', { name: 'New section', exact: true }).click();
    await expect(documentTab.locator('.doc-tabs').getByRole('tab')).toHaveCount(2);
    const earnedStrip = await box(documentTab.locator('.doc-tabs'));
    const multiPage = await box(documentTab.locator('.doc-page-frame'));
    expect(Math.abs(multiPage.y - singlePage.y - earnedStrip.height), 'a single-section page starts one measured section-strip height earlier').toBeLessThanOrEqual(1);
    expect(Math.abs(singlePage.height - multiPage.height - earnedStrip.height), 'the removed row becomes actual page height').toBeLessThanOrEqual(1);
    await shot(maws, info, 'document-two-sections');
    await documentTab.getByRole('button', { name: 'Delete Tab 2', exact: true }).click();
    await expect(documentTab.locator('.doc-tabs')).toHaveCount(0);
    await expect(documentTab.locator('.ds-doc .ProseMirror')).toContainText('The main area is the main thing.');
    await expect.poll(async () => (await box(documentTab.locator('.doc-page-frame'))).height).toBe(singlePage.height);
    await info.attach(`document-chrome-regression-${width}x${height}.json`, { body: Buffer.from(JSON.stringify({ window: { width, height }, singlePage, multiPage, earnedStrip, recoveredPagePixels: singlePage.height - multiPage.height }, null, 2)), contentType: 'application/json' });
    await expect(documentTools.getByRole('button', { name: 'Version history', exact: true })).toHaveCount(1);
    await expect(documentTools.getByRole('button', { name: /^Comments(?: |$)/ })).toHaveCount(1);
    await expect(documentTools.getByRole('button', { name: 'Add comment', exact: true })).toBeVisible();
    await expect(main(page).locator('[data-editor-header]').getByRole('button', { name: /^(Version history|Comments|\d+ open comments?)$/ })).toHaveCount(0);
    await noReservedPanel(page);
    await singleChromeRow(page);
    await shot(maws, info, 'document-main');
    const deckTab = await openArtifact(page, 'UX2 review', deck.id);
    await expect(deckTab.locator('[data-deck-editor]')).toBeVisible({ timeout: 15_000 });
    await expect(deckTab.locator('[data-deck-editor]')).toContainText('Main is the main thing');
    await expect(main(page).locator('[data-editor-header]')).toHaveCount(0);
    const deckTools = deckTab.getByRole('toolbar', { name: 'Deck', exact: true });
    await expect(deckTools.locator('[data-editor-toolbar]')).toBeVisible();
    await expect(deckTools.getByRole('button', { name: 'Present', exact: true })).toBeVisible();
    await expect(deckTools.getByRole('button', { name: 'Deck actions', exact: true })).toBeVisible();
    const mainBox = await box(main(page));
    const toolbarBox = await box(deckTools);
    expect(toolbarBox.y, 'the working toolbar is flush with main; no metadata row remains above it').toBe(mainBox.y);
    const notesToggle = deckTab.locator('[data-notes-disclosure]');
    await expect(notesToggle).toHaveAttribute('aria-expanded', 'false');
    const foldedNotes = await box(deckTab.locator('.deck-notes'));
    const foldedStage = await box(deckTab.locator('.deck-stage'));
    expect(foldedNotes.height, 'unused notes occupy only the approved disclosure row').toBeLessThanOrEqual(28.5);
    await notesToggle.click();
    await expect(deckTab.getByRole('textbox', { name: 'Speaker notes' })).toBeVisible();
    const expandedNotes = await box(deckTab.locator('.deck-notes'));
    const expandedStage = await box(deckTab.locator('.deck-stage'));
    expect(expandedNotes.height).toBeGreaterThan(foldedNotes.height);
    expect(Math.abs(foldedStage.height - expandedStage.height - (expandedNotes.height - foldedNotes.height)), 'folding notes gives the stage the actual measured height, not a presumed pixel budget').toBeLessThanOrEqual(1);
    await shot(maws, info, 'deck-notes-expanded');
    await notesToggle.click();
    await expect.poll(async () => (await box(deckTab.locator('.deck-stage'))).height).toBe(foldedStage.height);
    await info.attach(`deck-chrome-regression-${width}x${height}.json`, { body: Buffer.from(JSON.stringify({ window: { width, height }, main: mainBox, toolbar: toolbarBox, foldedNotes, expandedNotes, foldedStage, expandedStage, currentBuildRecoveredStagePixels: foldedStage.height - expandedStage.height }, null, 2)), contentType: 'application/json' });
    await noReservedPanel(page);
    await singleChromeRow(page);
    await deckFilmstripPlacement(deckTab, width === 1280);
    await deckToolbarPlacement(deckTab);
    await shot(maws, info, 'deck-main');
    const toolbar = deckTab.getByRole('toolbar', { name: 'Deck', exact: true });
    // the word cut (G401): Inspector is a named glyph, its word its name and tooltip, nothing drawn but the glyph
    await expect(toolbar.getByRole('button', { name: 'Inspector', exact: true })).toHaveText('');
    await expect(toolbar.getByRole('button', { name: 'Inspector', exact: true }).locator('svg')).toHaveCount(1);
    await expect(toolbar.getByRole('button', { name: 'Version history', exact: true })).toHaveCount(1);
    await expect(toolbar.getByRole('button', { name: /^Comments(?: |$)/ })).toHaveCount(1);
    await expect(toolbar.getByRole('button', { name: 'Add comment', exact: true })).toBeVisible();
    await expect(main(page).locator('[data-editor-header]').getByRole('button', { name: /^(Inspector|Version history|Comments|\d+ open comments?)$/ })).toHaveCount(0);
    await toolbar.getByRole('button', { name: 'Inspector', exact: true }).click();
    await toolbar.getByRole('button', { name: 'Version history', exact: true }).click();
    await expect(deckTab.locator('.deck-tool-card')).toHaveCount(2);
    await page.mouse.move(0, 0); // pressed, not merely hovered
    const activeToolColor = await deckTab.locator('[data-deck-editor]').evaluate((node) => getComputedStyle(node).color);
    for (const name of ['Inspector', 'Version history']) {
      const toggle = toolbar.getByRole('button', { name, exact: true });
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await expect(toggle).toHaveCSS('color', activeToolColor);
      await expect(toggle).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    // Fit uses the measured width left by the floating stack, not the full stage underneath it (l7-shell-02).
    await expect.poll(async () => {
      const slide = await box(deckTab.locator('[data-stage-slide]').first());
      const cards = await box(deckTab.locator('.deck-tool-cards'));
      return slide.x + slide.width <= cards.x + 1;
    }, { message: 'the fitted slide stays visible beside its document tools' }).toBe(true);
    await deckFilmstripPlacement(deckTab, width === 1280);
    await deckToolbarPlacement(deckTab);
    await shot(maws, info, 'deck-tools');
    await toolbar.getByRole('button', { name: 'Arrange', exact: true }).click();
    await expect(page.getByRole('menu', { name: 'Arrange', exact: true }).getByRole('menuitem')).toHaveCount(9);
    await shot(maws, info, 'deck-arrange-menu');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu', { name: 'Arrange', exact: true })).toHaveCount(0);
    await toolbar.getByRole('button', { name: 'Version history', exact: true }).click();
    await toolbar.getByRole('button', { name: 'Inspector', exact: true }).click();
  }
  expect(maws.consoleErrors()).toEqual([]);
});


// Another session's tab keeps its name in a tight row, where a tool's or a file's is its icon alone (session tabs,
// 2026-12-22), so the row is filled with the tabs of twenty more synthetic sessions, copies of the scenario's second one.
// eslint-disable-next-line no-empty-pattern -- this case owns its launch over a scenario of its own
test('Acceptance: overflowing tabs remain reachable and F6 visits cards and surface content', async ({}, info) => {
  test.setTimeout(180_000);
  const scratch = mkdtempSync(join(tmpdir(), 'maws-ux2-overflow-'));
  const source = join(scratch, 'scenario.json');
  const scenario = JSON.parse(readFileSync(join(REPO_ROOT, 'test/fixtures/panel/harness-sessions.json'), 'utf8')) as { sessions: { appId: string; engineSessionId: string; title: { text: string } }[]; digests: { appSessionId: string }[] };
  const guests = Array.from({ length: 20 }, (_, i) => `Another session ${String(i + 1).padStart(2, '0')}`);
  const [session, digest] = [scenario.sessions.find((one) => one.appId === 'B')!, scenario.digests.find((one) => one.appSessionId === 'B')!];
  guests.forEach((title, i) => {
    const appId = `G${i + 1}`;
    scenario.sessions.push({ ...session, appId, engineSessionId: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, title: { ...session.title, text: title } });
    scenario.digests.push({ ...digest, appSessionId: appId });
  });
  writeFileSync(source, JSON.stringify(scenario));
  const maws = await launchMaws({ env: { ...ENV, MAWS_SESSION_SOURCE: `stub:${source}` } });
  try {
    await overflowingTabs(maws, info, guests);
  } finally {
    await maws.cleanup();
    rmSync(scratch, { recursive: true, force: true });
  }
});

async function overflowingTabs(maws: MawsLaunch, info: TestInfo, guests: readonly string[]): Promise<void> {
  const { page } = maws;
  await size(maws, 1280, 820);
  await openSession(page);
  const composer = main(page).locator('[contenteditable="true"]').first();
  await composer.focus();
  await menu(maws.app, 'region.focusNext');
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-region="cards"]') !== null)).toBe(true);
  await openSurface(page, 'Files');
  // Showing a surface hands it the keyboard (SurfaceRow's focusShown: F6's stop two frames later, Files' tree once its
  // listing answers), until the person's next key or pointer press. A focus() is neither, so a late hand-over could move
  // the keyboard back into the column and F6 would go on from there to the sidebar (ticket 729's second red). A click on
  // the composer is the person's press: it ends the hand-over, and the keyboard is where the person put it.
  await composer.click();
  await expect(composer, 'the keyboard in the composer').toBeFocused();
  await menu(maws.app, 'region.focusNext');
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-panel-content]') !== null)).toBe(true);
  // UX wave U6b-1 (docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, M4; L7): ten invented files kept
  // beside the chat, one tab each, in a column at its least width: the strip scrolls. Its selected tab, scrolled out of
  // view, is in view again once the F6 stop lands on it.
  const folder = mkdtempSync(join('/tmp/maws-harness/a', 'u6b-reveal-'));
  const names = Array.from({ length: 10 }, (_, i) => `reveal-${String(i + 1).padStart(2, '0')}.txt`);
  for (const name of names) writeFileSync(join(folder, name), `An invented file, ${name}.\n`);
  const tree = sideColumn(page).locator('[data-files-tab] [data-files-tree]');
  const folderRow = tree.getByRole('treeitem', { name: basename(folder), exact: true });
  await expect(folderRow, 'the invented folder in the session’s tree').toBeVisible({ timeout: 20_000 });
  await folderRow.click();
  await expect(folderRow).toHaveAttribute('aria-expanded', 'true');
  for (const name of names) {
    await tree.getByRole('treeitem', { name, exact: true }).dblclick(); // its click opens the file beside the chat, the double-click keeps it
    // by its folder and name: the tree's root may be the real path of /tmp (/private/tmp)
    await expect(sideColumn(page).locator(`[data-files-tab][data-file$="/${basename(folder)}/${name}"]`), `${name} beside the chat`).toBeVisible();
    await expect(sideColumn(page).locator('[data-side-strip] [data-tab-id][data-preview="true"]'), `${name} kept`).toHaveCount(0);
  }
  const resizer = panel(page).getByRole('separator', { name: 'Resize right panel', exact: true });
  await resizer.focus();
  await page.keyboard.press('Home');
  await expect(resizer, 'the column at its least width').toHaveAttribute('aria-valuenow', '280');
  const sideTabs = sideGroup(page, 'upper').locator('[data-side-strip] [role="tablist"]');
  await expect.poll(() => sideTabs.evaluate((el) => el.scrollWidth - el.clientWidth), { message: 'the side strip scrolls' }).toBeGreaterThan(0);
  const first = sideTab(sideColumn(page), names[0]!);
  await first.click();
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await sideTabs.evaluate((el) => void (el.scrollLeft = el.scrollWidth));
  await expect.poll(async () => (await box(first)).x < (await box(sideTabs)).x - 1, { message: 'the selected tab scrolled out of view' }).toBe(true);
  await composer.focus();
  await menu(maws.app, 'region.focusNext');
  await expect(first, 'the F6 stop lands on the strip’s selected tab').toBeFocused();
  await expect.poll(async () => {
    const [strip, tab] = [await box(sideTabs), await box(first)];
    return tab.x >= strip.x - 1 && tab.x + tab.width <= strip.x + strip.width + 1;
  }, { message: 'the selected tab in view after F6' }).toBe(true);
  await hideSurface(page, 'Files');
  rmSync(folder, { recursive: true, force: true }); // with the column hidden, no tree or viewer of these files is drawn

  for (const title of guests) {
    await (await sidebarRow(page, title)).click({ modifiers: ['Meta'] });
    await expect(mountedTab(page, title)).toHaveAttribute('aria-selected', 'true');
  }
  await expect(page.locator('[data-chrome-tabs]').getByRole('tab')).toHaveCount(21);
  await menu(maws.app, 'diagnostics.open'); // UX wave U7b: Diagnostics stands for the tab of no session Settings was
  await expect(page.locator('[data-chrome-tabs]').getByRole('tab')).toHaveCount(22);
  await settingsAddsNoTab(maws);
  // UX wave U7b (M5's observation; the branch review): Back shows the strip at the offset it had when the page opened.
  // With a side column open the title bar spans main's columns only, and a page widens it across the column, which
  // clamps the hidden strip's offset. The strip is left 40 px short of its end, and the tab drawn at its centre is put in
  // front, wholly in view, so neither the click nor keeping the tab in front in view moves the strip: after Back only the
  // restored offset puts it back where it was, since the clamp left it short of that. (The first Mac run: the strip's
  // last tab cannot be in view 40 px short of the strip's end, which its own last 40 px are.)
  const list = page.locator('[data-chrome-tabs] [role="tablist"]');
  const widthBefore = await list.evaluate((el) => el.clientWidth);
  await openSurface(page, 'Background');
  // Ticket 729: the column narrows the strip once, and the strip's observer delivers that resize a frame or more later,
  // scrolling the tab in front (Diagnostics, the strip's last) back into view: the one reveal still due once the column
  // is open. Until it runs the narrowed strip keeps its old, smaller offset, a column's width short of its new end; after
  // it the strip is at its end. Settle on that state before reading the overflow, so no reveal is left to undo the
  // offset set below, and the polls after it still fail on anything else that moves the strip.
  await expect.poll(() => list.evaluate((el, before) => el.clientWidth < before && el.scrollWidth - el.clientWidth - el.scrollLeft < 1, widthBefore),
    { message: 'the narrowed strip shows the tab in front at its end' }).toBe(true);
  const overflow = await list.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow, 'the strip overflows by more than the step short of its end').toBeGreaterThan(80);
  // the offset the scene sets is known, so every read below waits on that value, not on two reads agreeing
  const offset = overflow - 40;
  await list.evaluate((el, to) => { el.scrollLeft = to; }, offset);
  await expect.poll(() => list.evaluate((el) => el.scrollLeft), { message: 'the strip is scrolled, short of its end' }).toBe(offset);
  const centre = await list.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('[role="tab"]')?.getAttribute('data-tab-id') ?? null;
  });
  expect(centre, 'a tab is drawn at the strip’s centre').not.toBeNull();
  const inFront = list.locator(`[role="tab"][data-tab-id="${centre}"]`);
  await inFront.click();
  await expect(inFront).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => list.evaluate((el) => el.scrollLeft), { message: 'putting the tab in view in front moved nothing' }).toBe(offset);
  const [stripBox, tabBox] = [await box(list), await box(inFront)];
  expect(tabBox.x + tabBox.width, 'the tab in front is in view').toBeLessThanOrEqual(stripBox.x + stripBox.width + 1);
  expect(tabBox.x, 'the tab in front is in view').toBeGreaterThanOrEqual(stripBox.x - 1);
  await openAppDestination(page, 'Customize');
  await expect.poll(() => list.evaluate((el) => el.scrollLeft), { message: 'the wider strip under the page clamps the offset' }).not.toBe(offset);
  await backToTabs(page);
  await expect(inFront).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => list.evaluate((el) => el.scrollLeft), { message: 'Back shows the strip at the same offset' }).toBe(offset);
  await hideSurface(page, 'Background');
  for (const dimensions of [...SIZES, { width: 900, height: 820 }, { width: 620, height: 820 }]) {
    await size(maws, dimensions.width, dimensions.height);
    const all = page.getByRole('button', { name: 'All tabs', exact: true });
    await expect(all).toBeVisible();
    const chromeBox = await box(page.locator('[data-chrome-tabs]'));
    const overflowBox = await box(all);
    expect(overflowBox.x + overflowBox.width).toBeLessThanOrEqual(chromeBox.x + chromeBox.width + 1);
    await all.click();
    await expect(page.getByRole('menuitemradio', { name: 'Diagnostics', exact: true })).toBeVisible();
    await shot(maws, info, 'acceptance-tab-overflow');
    await page.getByRole('menuitemradio', { name: 'Diagnostics', exact: true }).click();
    await expect(page.locator('[data-chrome-tabs]').getByRole('tab', { name: 'Diagnostics', exact: true })).toHaveAttribute('aria-selected', 'true');
  }

  // Files used to squeeze even this short selected name down to a handful of letters.
  await size(maws, 1280, 820);
  await page.getByRole('button', { name: 'All tabs', exact: true }).click();
  await page.getByRole('menuitemradio', { name: /^Harness A(?: ·|$)/ }).click();
  await openSurface(page, 'Files');
  const title = activeMainTab(page).getByText('Harness A', { exact: true });
  await expect.poll(() => title.evaluate((el) => {
    const bounds = el.closest('[role="tablist"]')!.getBoundingClientRect();
    const name = el.getBoundingClientRect();
    return name.left >= bounds.left - 1 && name.right <= bounds.right + 1 && el.scrollWidth <= el.clientWidth + 1;
  }), { message: 'the full selected session name stays in the strip beside Files' }).toBe(true);
  expect(maws.consoleErrors()).toEqual([]);
}

// The word cut (W13): a file tab's mark is the file glyph, where the extension's badge was; the extension is in its name.
// Session tabs (2026-12-22, "What tabs are called"): in a row whose names do not all fit, a file's tab behind the front one
// is its icon with its pin and its dirty mark, its name still its accessible name and its path its tip; in a row they fit,
// it has its name and its Close too.
test('Acceptance: compact inactive file tabs contain their file glyph, pin, dirty mark and close hit target', async () => {
  test.setTimeout(90_000);
  const { writeFileSync } = await import('node:fs');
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
    await settingsAddsNoTab(maws); // UX wave U7b: Settings is a dialog; Diagnostics is the other tab that takes the front
    await expect(tab, 'the dialog left the file tab in front').toHaveAttribute('aria-selected', 'true');
    await menu(maws.app, 'diagnostics.open');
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
    for (const dimensions of [...SIZES, { width: 900, height: 820 }]) {
      await size(maws, dimensions.width, dimensions.height);
      await expect(list, 'the names do not all fit').toHaveAttribute('data-tight', 'true');
      await tab.hover();
      await expect(tab.locator('[data-tab-title]'), 'the icon stands for the name').toBeHidden();
      await expect(closeOf(tab)).toBeHidden();
      expect((await box(tab)).width, 'decorated tabs stay compact instead of retaining their full title width').toBeLessThanOrEqual(160);
      await expect.poll(drawn, { message: 'the glyph, the pin and the dirty mark stay inside their own inactive tab, without overlap' }).toEqual({ parts: 3, inside: true, noOverlap: true });
    }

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

// U6a (the UX wave's U6, first landing; A7 and A9): the side surfaces' chords are menu accelerators, View reads in groups
// with five submenus, and the shortcut sheet groups its keys as the menus do. A key equivalent cannot be pressed through
// Playwright (support/menu.ts), so the scene reads the installed menu and clicks its items by id. Free of how two surfaces
// arrange: each surface is shown and hidden again before the next.
// UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, §I; B1 and B13): after each click,
// where the keyboard is, polled: for Terminal, in its emulator's own input once its shell has drawn a prompt, and the
// first time a typed command reaches the shell; for Review and Files, inside the surface (the tool's own answer, else
// F6's stop for its tab); then in the composer once the same item hides the column, the column gone. Each item is
// clicked once main reads it enabled. And the open-column path, View ▸ Terminal over a column open on Review. Edit and
// Go hold this half's three rows in their places, and the sheet lists them under those groups.
// UX wave U6b-5b (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5b-zoom.md, §I; B10 and B13): View holds Zoom In, Zoom
// Out and Actual Size in no submenu, Actual Size disabled at 100 %, Zoom In at 200 % and Zoom Out at 50 %, each read
// from the installed menu (polled); each click waits on the window's zoom store reading the next factor; after a click
// the line "Zoom 110 %" is drawn, and after the next "Zoom 125 %" alone (polled; no time is asserted). The sheet lists
// the three under View.
test('U6a: ⌘J, ⇧⌘D and ⇧⌘F show and hide Terminal, Review and Files; View in groups; the sheet in the same groups', async ({ maws }) => {
  const { app, page } = maws;
  await size(maws, 1512, 982);
  await openSession(page);
  const installed = await app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu()!;
    const rows = (label: string) => menu.items.find((item) => item.label === label)!.submenu!.items;
    const shape = (label: string) => rows(label).map((item) => ({ id: item.id ?? null, type: item.type, label: item.label, accelerator: item.accelerator ?? null }));
    return {
      chords: ['surface.terminal', 'surface.review', 'surface.files'].map((id) => menu.getMenuItemById(id)?.accelerator ?? null),
      submenus: rows('View').filter((item) => item.type === 'submenu').map((item) => item.label),
      edit: shape('Edit'),
      go: shape('Go'),
      view: shape('View'),
      // UX wave U6b-5b: every id inside View's submenus
      nested: rows('View').flatMap((item) => item.submenu?.items.map((inner) => inner.id ?? null) ?? []),
    };
  });
  expect({ chords: installed.chords, submenus: installed.submenus }).toEqual({ chords: ['Cmd+J', 'Cmd+Shift+D', 'Cmd+Shift+F'], submenus: ['Tabs', 'More surfaces', 'Comments', 'Appearance', 'Developer'] });
  // U6b-5a (B13): Attach selection to chat after the Edit menu's own items and a separator; Back and Forward lead Go
  const read = (items: typeof installed.edit) => items.map(({ id, type, label, accelerator }) => (type === 'separator' ? type : { id, label, accelerator }));
  expect(read(installed.edit.slice(-2)), JSON.stringify(installed.edit)).toEqual([
    'separator',
    { id: 'terminal.attachSelection', label: 'Attach selection to chat', accelerator: 'Cmd+Shift+L' },
  ]);
  expect(read(installed.go.slice(0, 3)), JSON.stringify(installed.go)).toEqual([
    { id: 'go.back', label: 'Back', accelerator: 'Cmd+[' },
    { id: 'go.forward', label: 'Forward', accelerator: 'Cmd+]' },
    'separator',
  ]);

  // U6b-5b (B13): the three zoom items stand together in View, outside every submenu, with their chords
  const zoomIds: ZoomItem[] = ['zoom.in', 'zoom.out', 'zoom.reset'];
  const zoomAt = installed.view.findIndex((item) => item.id === 'zoom.in');
  expect(read(installed.view.slice(zoomAt, zoomAt + 3)), JSON.stringify(installed.view)).toEqual([
    { id: 'zoom.in', label: 'Zoom In', accelerator: 'Cmd+=' },
    { id: 'zoom.out', label: 'Zoom Out', accelerator: 'Cmd+-' },
    { id: 'zoom.reset', label: 'Actual Size', accelerator: null },
  ]);
  expect(installed.nested.filter((id) => id !== null && zoomIds.includes(id as ZoomItem)), 'no zoom item in a submenu').toEqual([]);

  // U6b-5a (B1): the keyboard follows each show and hide. The composer holds it first.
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

  // U6b-5b (B10): the items' ends and the line. At 100 % Actual Size is disabled; Zoom In twice draws "Zoom 110 %", then
  // "Zoom 125 %" alone: the first line's timer is held through the second act by the pointer over the toasts (Radix
  // pauses them while it moves there), so a line that was only left to expire would still be drawn beside it; at 200 %
  // Zoom In is disabled, at 50 % Zoom Out; Actual Size returns to 100 % each time.
  const enabledItems = async () => Object.fromEntries(await Promise.all(zoomIds.map(async (id) => [id, await zoomItemEnabled(app, id)] as const)));
  await expect.poll(() => zoomOfPage(page), { message: 'the window opens at 100 %' }).toBe(1);
  await expect.poll(enabledItems, { message: 'at 100 %: Actual Size disabled' }).toEqual({ 'zoom.in': true, 'zoom.out': true, 'zoom.reset': false });
  expect(await zoomAct(app, page, 'zoom.in')).toBe(1.1);
  await zoomLines(page).hover(); // the first line held
  await expect(zoomLines(page), 'the line says the size reached').toHaveText([zoomLineOf(1.1)]);
  expect(await zoomAct(app, page, 'zoom.in')).toBe(1.25);
  await expect(zoomLines(page), 'the second press’s line replaces the first, which was held').toHaveText([zoomLineOf(1.25)]);
  await pointerOffToasts(page);
  await zoomTo(app, page, 2);
  await expect.poll(enabledItems, { message: 'at 200 %: Zoom In disabled' }).toEqual({ 'zoom.in': false, 'zoom.out': true, 'zoom.reset': true });
  expect(await zoomAct(app, page, 'zoom.reset')).toBe(1);
  await expect.poll(enabledItems, { message: 'back at 100 %: Actual Size disabled again' }).toEqual({ 'zoom.in': true, 'zoom.out': true, 'zoom.reset': false });
  await zoomTo(app, page, 0.5);
  await expect.poll(enabledItems, { message: 'at 50 %: Zoom Out disabled' }).toEqual({ 'zoom.in': true, 'zoom.out': false, 'zoom.reset': true });
  expect(await zoomAct(app, page, 'zoom.reset')).toBe(1);
  await expect(zoomLines(page), 'Actual Size says it too').toHaveText([zoomLineOf(1)]);

  await menu(app, 'shortcuts.open');
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(sheet.getByRole('table', { name: 'View › Tabs' })).toBeVisible();
  await expect(sheet.getByRole('table', { name: 'View', exact: true }).getByRole('row', { name: /Terminal/ })).toContainText('⌘J');
  // U6b-5a (B13): this half's three rows, each under its menu's group with its chord
  await expect(sheet.getByRole('table', { name: 'Edit', exact: true }).getByRole('row', { name: /^Attach selection to chat/ })).toContainText(formatChord('Cmd+Shift+L'));
  await expect(sheet.getByRole('table', { name: 'Go', exact: true }).getByRole('row', { name: /^Back/ })).toContainText(formatChord('Cmd+['));
  await expect(sheet.getByRole('table', { name: 'Go', exact: true }).getByRole('row', { name: /^Forward/ })).toContainText(formatChord('Cmd+]'));
  // U6b-5b (B13): the zoom's three rows under View, the two with chords showing them
  const viewTable = sheet.getByRole('table', { name: 'View', exact: true });
  await expect(viewTable.getByRole('row', { name: /^Zoom In/ })).toContainText(formatChord('Cmd+='));
  await expect(viewTable.getByRole('row', { name: /^Zoom Out/ })).toContainText(formatChord('Cmd+-'));
  await expect(viewTable.getByRole('row', { name: /^Actual Size/ })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  expect(maws.consoleErrors()).toEqual([]);
});

// UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, §I; B7): Go ▸ Back and Forward,
// clicked in main by id once the item reads enabled (a menu accelerator cannot be pressed through Playwright). Each step
// waits on what it shows: the tab in front by its `aria-selected`, the page by its region, the Overview by its panel
// drawn or gone, the ends by the items' `enabled`. Session tabs (2026-12-22): a place is a session's space, the space of no
// session (what the window launches with), a page or the Overview. A, then B, then Customize; back to the first place and
// forward to the last; the Settings dialog over B, which Back closes as it shows A; the Overview, out of it and into it
// again; and the tabs of a space, which are no places: one opened, moved to a split and closed adds nothing to the record
// and takes nothing from ahead.
test('U6b-5: Back and Forward walk the places the window showed', async ({ maws }) => {
  const { app, page } = maws;
  await size(maws, 1512, 982);
  const enabled = (id: 'go.back' | 'go.forward') => app.evaluate(({ Menu }, item) => Menu.getApplicationMenu()?.getMenuItemById(item)?.enabled ?? null, id);
  const step = async (id: 'go.back' | 'go.forward') => {
    await expect.poll(() => enabled(id), { message: `${id} enabled` }).toBe(true);
    await menu(app, id);
  };
  const inFront = (title: string) => expect(mountedTab(page, title), `${title} in front`).toHaveAttribute('aria-selected', 'true');
  const overview = page.getByRole('dialog', { name: 'Overview' });
  const customize = pageRegion(page);

  // no session, then A, B, Customize
  await expectEmptyPane(main(page), { timeout: 15_000 });
  await expect.poll(() => enabled('go.back'), { message: 'Back disabled at the first place' }).toBe(false);
  await expect.poll(() => enabled('go.forward'), { message: 'Forward disabled at the last place' }).toBe(false);
  await openSession(page);
  await (await sidebarRow(page, 'Harness B')).click(); // its own space
  await inFront('Harness B');
  await expect(mountedTabs(page), 'B’s chat alone').toHaveCount(1);
  await openAppDestination(page, 'Customize');

  // back to the first place, then forward to the last
  await step('go.back');
  await expect(customize).toHaveCount(0);
  await inFront('Harness B');
  await step('go.back');
  await inFront('Harness A');
  await step('go.back');
  await expectEmptyPane(main(page));
  await expect.poll(() => enabled('go.back'), { message: 'Back disabled at the first place' }).toBe(false);
  await step('go.forward');
  await inFront('Harness A');
  await step('go.forward');
  await inFront('Harness B');
  await step('go.forward');
  await expect(customize).toHaveAttribute('data-destination', 'customize');
  await expect.poll(() => enabled('go.forward'), { message: 'Forward disabled at the last place' }).toBe(false);

  // the Settings dialog over B: Back closes it and shows A
  await step('go.back');
  await expect(customize).toHaveCount(0);
  await inFront('Harness B');
  await menu(app, 'settings.open');
  await expect(settingsDialog(page)).toBeVisible();
  await step('go.back');
  await expect(settingsDialog(page)).toHaveCount(0);
  await inFront('Harness A');

  // the Overview over A: Back closes it and shows A; Forward opens it again over A
  await menu(app, 'tab.overview');
  await expect(overview).toBeVisible();
  await step('go.back');
  await expect(overview).toHaveCount(0);
  await inFront('Harness A');
  await step('go.forward');
  await expect(overview).toBeVisible();
  await inFront('Harness A');
  await expect.poll(() => enabled('go.forward'), { message: 'Forward disabled at the last place' }).toBe(false);
  await overview.getByRole('button', { name: 'Close Overview' }).click();
  await expect(overview).toHaveCount(0);

  // a space's tabs are no places: B as a tab in A's space, split, the other pane, and closed, with B's own space ahead
  await (await sidebarRow(page, 'Harness B')).click();
  await inFront('Harness B');
  await step('go.back');
  await inFront('Harness A');
  await (await sidebarRow(page, 'Harness B')).click({ modifiers: ['Meta'] });
  await inFront('Harness B');
  await expect(mountedTabs(page), 'A’s chat and B beside it').toHaveCount(2);
  await menu(app, 'pane.split');
  await expect(main(page).locator('[data-pane="1"]')).toBeVisible();
  const front = () => activeMainTab(page).getAttribute('aria-label');
  await expect.poll(front).toBe('Harness B');
  await menu(app, 'pane.focusOther');
  await expect.poll(front, { message: 'the other pane’s tab in front' }).toBe('Harness A');
  await menu(app, 'pane.focusOther');
  await expect.poll(front).toBe('Harness B');
  await menu(app, 'tab.close');
  await expect(mountedTab(page, 'Harness B'), 'B’s tab closed').toHaveCount(0);
  await inFront('Harness A');
  await step('go.forward'); // still what was ahead: B's own space
  await inFront('Harness B');
  await expect(mountedTabs(page)).toHaveCount(1);
  await step('go.back');
  await inFront('Harness A');
  await expect(mountedTabs(page), 'Back reopens no closed tab').toHaveCount(1);
  expect(maws.consoleErrors()).toEqual([]);
});

// UX wave U6b-3b (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3b-go-to-file.md, §G, scene G5; acceptance B4, A13 for the
// row files.goToFile): Go ▸ Go to file, read from the application menu by id, directly under Command palette with ⌘P and
// no separator between them. Its enabled state follows the side column: polled to false with no session (the window as
// it launches, no tab open), true once a session is open, false under the Settings dialog and under the Overview and true
// again once each is closed; each act waits on its own mark (the dialog, the Overview, their absence) before the poll.
// The shortcut sheet lists the row under Go with ⌘P.
test('G5: Go ▸ Go to file stands under Command palette with ⌘P; disabled with no session, with Settings open and with the Overview open; enabled with a session; the sheet lists it under Go', async ({ maws }) => {
  const { app, page } = maws;
  const goRows = await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()!
      .items.find((item) => item.label === 'Go')!
      .submenu!.items.map((item) => ({ id: item.id ?? null, type: item.type, label: item.label, accelerator: item.accelerator ?? null })),
  );
  const palette = goRows.findIndex((row) => row.id === 'palette.open');
  expect(palette, `Command palette in Go: ${JSON.stringify(goRows)}`).toBeGreaterThanOrEqual(0);
  expect(goRows[palette + 1], 'Go to file directly under Command palette, with ⌘P, no separator between them').toEqual({ id: 'files.goToFile', type: 'normal', label: 'Go to file', accelerator: 'Cmd+P' });

  const enabled = async () => (await goToFileRow(app))?.enabled ?? null;
  await expectEmptyPane(main(page), { timeout: 15_000 }); // the word cut (W22): the area's name, not a drawn sentence
  await expect.poll(enabled, { message: 'disabled with no session in the side column' }).toBe(false);
  await openSession(page);
  await expect.poll(enabled, { message: 'enabled with a session in the side column' }).toBe(true);

  await menu(app, 'settings.open');
  await expect(settingsDialog(page)).toBeVisible();
  await expect.poll(enabled, { message: 'disabled with the Settings dialog open' }).toBe(false);
  await page.keyboard.press('Escape');
  await expect(settingsDialog(page)).toHaveCount(0);
  await expect.poll(enabled, { message: 'enabled once Settings is closed' }).toBe(true);

  await menu(app, 'tab.overview');
  const overview = page.getByRole('dialog', { name: 'Overview' });
  await expect(overview).toBeVisible();
  await expect.poll(enabled, { message: 'disabled with the Overview open' }).toBe(false);
  await overview.getByRole('button', { name: 'Close Overview' }).click();
  await expect(overview).toHaveCount(0);
  await expect.poll(enabled, { message: 'enabled once the Overview is closed' }).toBe(true);

  await menu(app, 'shortcuts.open');
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(sheet.getByRole('table', { name: 'Go', exact: true }).getByRole('row', { name: /Go to file/ }), 'the sheet lists it under Go, with ⌘P').toContainText('⌘P');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  expect(maws.consoleErrors()).toEqual([]);
});

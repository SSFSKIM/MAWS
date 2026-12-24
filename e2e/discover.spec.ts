// P4-AGG's Discover group (`pnpm e2e:discover`, MAWS_DISCOVER_E2E=1; the spec skips itself otherwise, so `pnpm e2e` is
// unchanged): docs/doperpowers/specs/2026-10-24-plugin-aggregator-design.md, acceptance 3 and 4 (M3); the home, the
// labels, the offline sources, All and the skills are proven in src/main/catalog, src/renderer/src/customize and
// src/main/customization. The app runs the real pinned engine (support/real-engine.ts: MAWS_E2E_ENGINE_BIN, which the job's
// scripts/provision-engine.sh exports, else the installed 2.1.309; missing or another version fails the run, never
// skips) over the Discover scratch (support/discover-scratch.ts): a scratch HOME, CLAUDE_CONFIG_DIR and projects, the
// engine's Anthropic Directory off, the recorded catalog sources (MAWS_CATALOG_FIXTURES) and the local test marketplace,
// which the test-source descriptor makes discoverable before it is added. Every engine listing and mutation here is the
// unmodified CLI's own; Discover reads only `catalog.*`.
//   install:   the test marketplace added by path from the Add menu while Discover shows makes its routes present without
//              reopening the page, and removing it from Manage marketplaces brings the add step back; + before the
//              marketplace is added: the add step, the contents and the hook that runs code; the real CLI adds and
//              installs; settings, the engine's own listing, My items (acceptance 3).
//   projects:  installed at project scope in A reads Installed there and "In another project" in B, where
//              Not installed keeps it and + installs it at B's project scope (acceptance 4).
// UX wave U11c: Customize's head chooses the view (My items | Discover) and the kind (Show); a scene reaches Discover's
// Plugins by the two (support/customize.ts), and the page opened by the sidebar lands on My items, All.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { invoke, value } from './support/c7-replay';
import { chooseCustomize, customizePage, showChoice, viewChoice } from './support/customize';
import { firstRead } from './support/discover-read';
import { TEST_MARKETPLACE } from './support/discover-scratch';
import { launchMaws, type MawsLaunch } from './support/launch';
import { openAppDestination } from './support/shell';

test.skip(process.env.MAWS_DISCOVER_E2E !== '1', 'the Discover e2e runs under pnpm e2e:discover (MAWS_DISCOVER_E2E=1)');
test.describe.configure({ timeout: 360_000 });

const CLI_MS = 120_000; // one CLI action, the engine's own start included, on a loaded runner

let maws: MawsLaunch | null = null;
test.afterEach(async () => {
  await maws?.cleanup();
  maws = null;
});

// The engine's own CLI against the launch's scratch configuration and HOME only.
function engineCli(launch: MawsLaunch, args: string[]): string {
  const engine = launch.realEngine!;
  return execFileSync('/usr/bin/env', ['-i', `HOME=${engine.scratch.home}`, `CLAUDE_CONFIG_DIR=${engine.scratch.configDir}`, 'PATH=/usr/bin:/bin', 'DISABLE_AUTOUPDATER=1', 'TERM=dumb', engine.bin, ...args], { cwd: engine.scratch.projects[0], encoding: 'utf8', timeout: CLI_MS });
}

// UX wave U7b (O-40): Customize is a page beside the sidebar, not a main tab. UX wave U11c: Discover's Plugins, reached by
// the head's view and Show; the head's tools (the Add menu) are found in the page.
const pane = (page: Page) => page.locator('[data-discover="plugins"]');
// the last grid of the pane: All on the home, else the narrowed results
const results = (page: Page) => pane(page).locator('[data-catalog-results]').last();
const byName = (scope: Locator, installName: string) => scope.locator(`[data-catalog-card][data-install-name="${installName}"]`);
const sheet = (page: Page) => page.locator('[data-plugins-sheet="install"]');

// Discover's Plugins, once its catalog is shown: a cwd's first read runs the engine's CLI (support/discover-read.ts).
async function openDiscover(page: Page): Promise<void> {
  const read = await firstRead(page);
  await openAppDestination(page, 'Customize');
  await chooseCustomize(page, { view: 'Discover', show: 'Plugins' });
  await expect(pane(page)).toBeVisible();
  await read(pane(page), 'plugins');
}

async function search(page: Page, text: string): Promise<void> {
  await page.getByRole('searchbox', { name: 'Search all sources' }).fill(text);
}

// A fresh search: the home first, so the next results cannot be the last search's.
async function searchAfresh(page: Page, text: string): Promise<void> {
  await search(page, '');
  await expect(pane(page).locator('[data-discover-home]')).toBeVisible();
  await search(page, text);
}

// The card's whole-card target, by keyboard: focus it, Enter (the spec's keyboard decision).
async function openCard(page: Page, card: Locator): Promise<void> {
  await card.locator('[data-card-open]').focus();
  await page.keyboard.press('Enter');
}

// A sheet's Details: the exact commands and the files they write (the owner's ruling, 2026-10-25).
const details = (s: Locator) => s.getByRole('button', { name: 'Details', exact: true });
async function openDetails(s: Locator): Promise<void> {
  if ((await details(s).getAttribute('aria-expanded')) === 'false') await details(s).click();
  await expect(details(s)).toHaveAttribute('aria-expanded', 'true');
  await expect(s.locator('[data-plugins-argv]')).toBeVisible();
}

// The sheet once plugins.env answered: its commands and files behind Details, which every opening shows closed.
async function sheetFor(page: Page, card: Locator, name: string): Promise<Locator> {
  await card.getByRole('button', { name: `Add ${name}`, exact: true }).click();
  await expect(details(sheet(page))).toBeVisible({ timeout: 30_000 });
  await expect(details(sheet(page))).toHaveAttribute('aria-expanded', 'false');
  await expect(sheet(page).locator('[data-plugins-argv]')).toHaveCount(0);
  return sheet(page);
}

async function cancel(s: Locator): Promise<void> {
  await s.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(s).toBeHidden();
}

async function argvOf(s: Locator, attribute: 'data-plugins-argv' | 'data-plugins-add-argv'): Promise<string[]> {
  await openDetails(s);
  return JSON.parse((await s.locator(`[${attribute}]`).getAttribute(attribute))!) as string[];
}
// The add step's command, behind Details: there while the engine lacks the marketplace, absent once it has it.
async function expectAddSteps(s: Locator, count: 0 | 1): Promise<void> {
  await openDetails(s);
  await expect(s.locator('[data-plugins-add-argv]')).toHaveCount(count);
}

// The Add menu's marketplace dialogs (Add marketplace, Manage marketplaces), as the person uses them.
async function addMarketplace(page: Page, source: string, name: string): Promise<void> {
  await customizePage(page).getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Add marketplace', exact: true }).click();
  const dialog = page.locator('[data-marketplaces-dialog="add"]');
  await dialog.getByRole('textbox', { name: 'Source' }).fill(source);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  const add = page.locator('[data-plugins-sheet="marketplace-add"]');
  await expect(details(add)).toBeVisible({ timeout: 30_000 });
  await openDetails(add);
  await add.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.locator('[data-marketplace-add-line]')).toContainText(`Successfully added marketplace: ${name}`, { timeout: CLI_MS });
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
}
async function removeMarketplace(page: Page, name: string): Promise<void> {
  await customizePage(page).getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Manage marketplaces', exact: true }).click();
  const manage = page.locator('[data-marketplaces-dialog="manage"]');
  await manage.locator(`[data-marketplace-row="${name}"]`).getByRole('button', { name: /^More actions for / }).click();
  await page.getByRole('menuitem', { name: 'Remove…', exact: true }).click();
  const remove = page.locator('[data-plugins-sheet="marketplace-remove"]');
  await expect(details(remove)).toBeVisible({ timeout: 30_000 });
  await openDetails(remove);
  const acknowledge = remove.getByRole('checkbox', { name: 'I understand' });
  if ((await acknowledge.count()) > 0) await acknowledge.check();
  await remove.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(manage.locator(`[data-marketplace-result="${name}"]`)).toContainText(`Successfully removed marketplace: ${name}`, { timeout: CLI_MS });
  await expect(manage.locator(`[data-marketplace-row="${name}"]`)).toHaveCount(0);
  await manage.getByRole('button', { name: 'Done' }).click();
  await expect(manage).toBeHidden();
}

async function chooseProject(page: Page, name: string): Promise<void> {
  const read = await firstRead(page); // the project's catalog: its own first read
  const select = page.getByRole('combobox', { name: 'Project', exact: true });
  await select.selectOption((await select.locator('option', { hasText: name }).getAttribute('value'))!);
  await chooseCustomize(page, { view: 'Discover', show: 'Plugins' }); // the page is the project's now
  await expect(pane(page)).toBeVisible();
  await read(pane(page), `plugins in ${name}`);
}

test('install: + adds the marketplace and installs through the real CLI; a marketplace added and removed under Discover', async () => {
  maws = await launchMaws({ realEngine: { projects: 1 } });
  const { page } = maws;
  const { configDir, marketplace } = maws.realEngine!.scratch;
  await openDiscover(page);

  await test.step('the test marketplace added by path from the Add menu while Discover shows: its routes present without reopening the page; removed from Manage marketplaces: the add step again', async () => {
    const id = `local:${marketplace}#plugins/skills-only`;
    const present = async () => (value(await invoke(page, 'catalog.item', { id, cwd: null })).install as { present?: boolean }).present;
    const card = () => results(page).locator(`[data-catalog-card="${id}"]`);
    await searchAfresh(page, 'skills-only');
    let s = await sheetFor(page, card(), 'skills-only');
    await expectAddSteps(s, 1);
    await cancel(s);
    await addMarketplace(page, marketplace, TEST_MARKETPLACE);
    await expect.poll(present, { timeout: CLI_MS }).toBe(true);
    await searchAfresh(page, 'skills-only'); // the same page: Discover was never left
    s = await sheetFor(page, card(), 'skills-only');
    await expectAddSteps(s, 0);
    await expect(s.locator('[data-catalog-summary]')).toHaveText(`Installs skills-only from ${TEST_MARKETPLACE}`);
    await expect(s.locator('[data-catalog-contents]')).toHaveText('Comes with: 2 skills');
    await cancel(s);
    await removeMarketplace(page, TEST_MARKETPLACE);
    await expect.poll(present, { timeout: CLI_MS }).toBe(false);
    await searchAfresh(page, 'skills-only');
    s = await sheetFor(page, card(), 'skills-only');
    await expectAddSteps(s, 1);
    await expect(s.locator('[data-catalog-summary]')).toHaveText(`Adds the marketplace ${TEST_MARKETPLACE} (user) and installs skills-only`);
    await cancel(s);
  });

  await test.step('+ on hooked before its marketplace is added: the add step, its contents, the hook that runs code; installed', async () => {
    await searchAfresh(page, 'hooked');
    const s = await sheetFor(page, byName(results(page), 'hooked'), 'hooked');
    await expect(s.locator('[data-catalog-summary]')).toHaveText(`Adds the marketplace ${TEST_MARKETPLACE} (user) and installs hooked`);
    await expect(s.locator('[data-catalog-contents]')).toHaveText('Comes with: hooks');
    await expect(s.locator('[data-runs-code]')).toHaveText('Includes components that run code on your computer: hooks.');
    await expect(s.getByRole('radio', { name: 'User' })).toBeChecked();
    expect(await argvOf(s, 'data-plugins-add-argv')).toEqual(expect.arrayContaining(['plugin', 'marketplace', 'add', marketplace, '--scope', 'user']));
    const install = await argvOf(s, 'data-plugins-argv');
    expect(install.slice(0, 3)).toEqual(['plugin', 'install', `hooked@${TEST_MARKETPLACE}`]);
    await s.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(s).toBeHidden();
    await expect(byName(results(page), 'hooked')).toHaveAttribute('data-installed', 'here', { timeout: 2 * CLI_MS });
  });

  await test.step('installed: the scratch settings, the engine’s own listing, My items', async () => {
    const settings = JSON.parse(readFileSync(join(configDir, 'settings.json'), 'utf8')) as { enabledPlugins?: Record<string, boolean>; extraKnownMarketplaces?: Record<string, { source: { source: string; path: string } }> };
    expect(settings.enabledPlugins?.[`hooked@${TEST_MARKETPLACE}`]).toBe(true);
    expect(settings.extraKnownMarketplaces?.[TEST_MARKETPLACE]?.source).toEqual({ source: 'directory', path: marketplace });
    const own = JSON.parse(engineCli(maws!, ['plugin', 'list', '--json'])) as { id: string; scope: string }[];
    expect(own.find((p) => p.id === `hooked@${TEST_MARKETPLACE}`)).toMatchObject({ scope: 'user' });
    await openCard(page, byName(results(page), 'hooked')); // installed here: it opens in My items, on Plugins
    await expect(viewChoice(page, 'My items')).toHaveAttribute('data-state', 'on');
    await expect(showChoice(page, 'Plugins')).toHaveAttribute('data-state', 'on');
    await expect(customizePage(page).locator(`[data-plugin-detail="hooked@${TEST_MARKETPLACE}"], [data-plugin-row="hooked@${TEST_MARKETPLACE}"]`).first()).toBeVisible({ timeout: CLI_MS });
  });
});

test('projects: installed at project scope in A reads Installed there and In another project in B; Not installed', async () => {
  maws = await launchMaws({ realEngine: { projects: 2 } });
  const { page } = maws;
  const [a, b] = maws.realEngine!.scratch.projects;
  for (const directory of maws.realEngine!.scratch.projects) value(await invoke(page, 'session.projects.add', { directory }));
  await openDiscover(page);
  const card = () => byName(results(page), 'remote-server');

  await test.step('in A: + at project scope adds the marketplace and installs there', async () => {
    await chooseProject(page, 'project-a');
    await searchAfresh(page, 'remote-server');
    const s = await sheetFor(page, card(), 'remote-server');
    await s.getByRole('radio', { name: 'Project' }).check();
    await expect(s.locator('[data-catalog-summary]')).toHaveText(`Adds the marketplace ${TEST_MARKETPLACE} (project) and installs remote-server`);
    await s.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(s).toBeHidden();
    await expect(card()).toHaveAttribute('data-installed', 'here', { timeout: 2 * CLI_MS });
    expect(JSON.parse(readFileSync(join(a, '.claude', 'settings.json'), 'utf8')).enabledPlugins?.[`remote-server@${TEST_MARKETPLACE}`]).toBe(true);
  });

  await test.step('Not installed leaves it out in A', async () => {
    await pane(page).getByRole('checkbox', { name: 'Not installed' }).check();
    await expect(card()).toHaveCount(0);
    await pane(page).getByRole('checkbox', { name: 'Not installed' }).uncheck();
    await expect(card()).toHaveCount(1);
  });

  await test.step('in B: In another project, + kept; Not installed shows it; installed from B at project scope', async () => {
    await chooseProject(page, 'project-b');
    await searchAfresh(page, 'remote-server');
    await expect(card()).toHaveAttribute('data-installed', 'elsewhere', { timeout: CLI_MS });
    await expect(card()).toContainText('In another project'); // the word cut (G278)
    // + still works: B's own install. The marketplace A added at project scope is in the engine's own registry
    // (plugins/known_marketplaces.json, one per configuration), which `plugin marketplace list` reads in B too, so the
    // engine has it there and the sheet is the install alone (measured on 2.1.309, gate run 40189614848).
    await pane(page).getByRole('checkbox', { name: 'Not installed' }).check(); // not installed here, so B's Not installed keeps it
    await expect(card()).toHaveCount(1);
    await expect(card()).toHaveAttribute('data-installed', 'elsewhere');
    const s = await sheetFor(page, card(), 'remote-server');
    await s.getByRole('radio', { name: 'Project' }).check();
    await expect(s.locator('[data-catalog-summary]')).toHaveText(`Installs remote-server from ${TEST_MARKETPLACE}`);
    expect(await argvOf(s, 'data-plugins-argv')).toEqual(expect.arrayContaining(['plugin', 'install', `remote-server@${TEST_MARKETPLACE}`, '--scope', 'project']));
    await s.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(s).toBeHidden();
    await expect(card()).toHaveCount(0, { timeout: 2 * CLI_MS }); // installed here now: Not installed leaves it out in B too
    await pane(page).getByRole('checkbox', { name: 'Not installed' }).uncheck();
    await expect(card()).toHaveAttribute('data-installed', 'here', { timeout: CLI_MS });
    expect(JSON.parse(readFileSync(join(b, '.claude', 'settings.json'), 'utf8')).enabledPlugins?.[`remote-server@${TEST_MARKETPLACE}`]).toBe(true);
    expect(JSON.parse(readFileSync(join(a, '.claude', 'settings.json'), 'utf8')).enabledPlugins?.[`remote-server@${TEST_MARKETPLACE}`]).toBe(true); // A's own install untouched
  });
});

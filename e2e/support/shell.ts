// Shell navigation only. Tests keep their assertions about the feature itself at the call site;
// chrome placement and the route to an optional surface belong here.
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { ACTIONS } from '../../src/shared/keymap/actions';
import { localRef } from './address';
import { applicationOf } from './launch';
import { menu } from './menu';
import { expectDrawn } from './screen-reader-only';

export const surfaceRow = (page: Page): Locator => page.locator('[data-surface-row][role="toolbar"]');
export const surface = (page: Page, toolId: string): Locator => page.locator(`[data-surface="${toolId}"]`);
export const mainTabs = (page: Page): Locator => page.locator('[data-chrome-tabs]');
export const mainTab = (page: Page, name: string | RegExp): Locator => mainTabs(page).getByRole('tab', { name, exact: typeof name === 'string' });
export const mainTabById = (page: Page, id: string): Locator => mainTabs(page).locator(`[role="tab"][data-tab-id="${id}"]`);
// The strip's tabs as mounted, drawn or not. Under a page the strip is invisible, and under the Settings dialog everything
// outside the dialog is hidden from accessibility, so a role query of the strip finds nothing there; an inventory of what
// the strip holds counts hidden tabs too (UX wave U7b). A tab a person clicks is found by `mainTab`.
export const mountedTabs = (page: Page): Locator => mainTabs(page).locator('[role="tab"]');
export const mountedTab = (page: Page, name: string | RegExp): Locator => mainTabs(page).getByRole('tab', { name, exact: typeof name === 'string', includeHidden: true });
export const activeMainTab = (page: Page): Locator => page.locator('[data-chrome-tabs]:has([data-focused="true"]) [data-focused="true"] [role="tab"][aria-selected="true"], [data-chrome-tabs]:not(:has([data-focused="true"])) [role="tab"][aria-selected="true"]').first();
// A session's cards (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Binding 1): a column of their own at the main
// area's right, beside an open tab too while a chat of 540 px has room left; else one line over the tab in view, which
// opens the same cards over it.
export const sessionCards = (page: Page): Locator => page.getByRole('complementary', { name: 'Session cards', exact: true });
export const cardsLine = (page: Page): Locator => page.locator('[data-cards-line]');
export const cardsOver = (page: Page): Locator => page.locator('[data-cards-over]');
/** The cards stand somewhere, in their column or behind the line over a tab, whichever this window has room for. */
export const expectCardsStand = (page: Page, message = 'the session’s cards stand'): Promise<void> => expect(sessionCards(page).or(cardsLine(page)), message).toHaveCount(1);
/** The cards by their titles, top to bottom, where `cards` draws them. */
export const cardTitles = (cards: Locator): Promise<string[]> =>
  cards.locator('[role="group"][aria-label="Session cards"] > section').evaluateAll((sections) => sections.map((section) => section.getAttribute('aria-label') ?? ''));
export const sidebarFooter = (page: Page): Locator => page.locator('[data-region="sidebar"] footer');
// UX wave U7b (O-47): usage is a ring at the title bar's own right end; a click opens the compact popover "Usage".
export const usageRing = (page: Page): Locator => page.locator('[data-toolbar] [data-usage-ring]');

// UX wave U7b (O-40; docs/doperpowers/plans/2026-11-12-ux-wave-U7-sidebar-title-bar-destinations.md, M8 decision 1):
// Settings is a modal dialog over the window, named "Settings"; Customize, Projects and the Artifacts library are a page
// right of the sidebar (`[data-region="page"]`), with Back and the page's name in the title bar where the strip was.
export const settingsDialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Settings', exact: true });
export async function openSettings(app: ElectronApplication, page: Page): Promise<Locator> {
  await menu(app, 'settings.open');
  await expect(settingsDialog(page)).toBeVisible();
  return settingsDialog(page);
}
export const pageRegion = (page: Page): Locator => page.locator('[data-region="page"]');
export const pageTitle = (page: Page): Locator => page.locator('[data-toolbar] [data-page-title]');
export async function backToTabs(page: Page): Promise<void> {
  await pageTitle(page).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(pageRegion(page)).toHaveCount(0);
}

// Destinations remain reachable when the narrow layout puts the sidebar in an overlay. Each opens a page, not a tab.
export async function openAppDestination(page: Page, name: 'Projects' | 'Artifacts' | 'Customize'): Promise<void> {
  const entry = page.getByRole('navigation', { name: 'App destinations' }).getByRole('button', { name, exact: true });
  if (await page.locator('[data-region="sidebar"]').evaluate((element) => element.hasAttribute('inert'))) await menu(applicationOf(page), 'sidebar.toggle');
  await entry.click();
  await expect(entry).toHaveAttribute('aria-current', 'page');
  // drawn, which Playwright's toBeVisible would also say of a screen-reader heading
  await expectDrawn(pageTitle(page).getByRole('heading', { level: 1, name, exact: true }), `${name} draws its title`);
  await expect(pageRegion(page)).toBeVisible();
  await expect(mountedTab(page, name), 'no tab of the page is mounted in the strip').toHaveCount(0);
}

// A tool in view is found by its id: its region is named by its tab, which says more than the tool's title ("Terminal 2",
// the file a Files tab shows). Any other name (a test's own tool, a tab that is no tool) is the region's.
const TOOL_IDS = new Map(Object.entries(ACTIONS).flatMap(([id, action]) => (id.startsWith('surface.') ? [[action.title as string, id.slice('surface.'.length)] as const] : [])).concat([['Artifacts', 'artifacts']]));
const namedSurface = (page: Page, name: string) => {
  const toolId = TOOL_IDS.get(name);
  return page.locator(`[data-region="panel"]:not([inert]) ${toolId === undefined ? `[data-surface][aria-label=${JSON.stringify(name)}]` : `[data-surface="${toolId}"]`}`);
};

async function chooseSurface(page: Page, name: string): Promise<void> {
  const button = surfaceRow(page).getByRole('button', { name, exact: true });
  if (await button.count()) await button.click();
  else {
    await surfaceRow(page).getByRole('button', { name: 'More surfaces', exact: true }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  }
}

// Idempotent even when narrow chrome folds active icons into More surfaces. A tool standing in the main space is not in the
// right sidebar: its icon brings its tab to the front there, and the tab's own menu moves it over.
// With no session shown and nothing else open, a tool stands in the main area and cannot leave it (Binding 3): show a session first.
export async function openSurface(page: Page, name: string): Promise<void> {
  if (!await namedSurface(page, name).count()) {
    await chooseSurface(page, name);
    const inMain = mainTabs(page).locator(`[role="tab"][aria-selected="true"][data-tab-id^="${TOOL_IDS.get(name) ?? name}:"]`);
    await expect(namedSurface(page, name).or(inMain).first()).toBeVisible();
    if (!await namedSurface(page, name).count()) {
      await inMain.first().click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Move to right sidebar', exact: true }).click();
    }
  }
  await expect(namedSurface(page, name)).toBeVisible();
}

// UX wave U8b: hiding a tool in view hides the right sidebar and closes nothing (its tab stays in the row, its instance
// kept), as its icon and its "Hide surface" do. A tool not in view is left as it is.
export async function hideSurface(page: Page, name: string): Promise<void> {
  if (!await namedSurface(page, name).count()) return;
  await sideColumn(page).getByRole('button', { name: 'Hide side column', exact: true }).click();
  await expect(namedSurface(page, name)).toHaveCount(0);
}

// The right sidebar (UX wave U8b, Interfaces §C.3): one or two groups, the upper and the lower, each a row of tabs over
// the body of its one tab in view (`[data-surface]`, the tool's id, named as its tab is).
export const sideColumn = (page: Page): Locator => page.locator('[data-region="panel"]:not([inert]) [data-surface-stack]');
export const sideGroup = (page: Page, group: 'upper' | 'lower'): Locator => sideColumn(page).locator(`section[data-side-group="${group}"]`);
export const sideTab = (scope: Page | Locator, name: string | RegExp): Locator => scope.locator('[data-side-strip]').getByRole('tab', { name, exact: typeof name === 'string' });
// A group's tabs by their names as the strip draws them, in strip order.
export const sideTabNames = async (page: Page, group: 'upper' | 'lower'): Promise<string[]> =>
  sideGroup(page, group).locator('[data-side-strip] [role="tab"]').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('aria-label') ?? tab.textContent ?? ''));

// A tab's menu (a right click on it): "Move below" from the upper group, "Move above" from the lower one.
export async function moveSideTab(page: Page, name: string, to: 'below' | 'above'): Promise<void> {
  await sideTab(sideColumn(page), name).click({ button: 'right' });
  await page.getByRole('menuitem', { name: to === 'below' ? 'Move below' : 'Move above', exact: true }).click();
}

// A tab's own close (its tool's guard runs): the tab leaves the strip and its instance goes.
export async function closeSideTab(page: Page, name: string): Promise<void> {
  const tab = sideTab(sideColumn(page), name).locator('xpath=ancestor::*[@data-tab-id][1]');
  await tab.hover();
  await tab.getByRole('button', { name: `Close ${name}`, exact: true }).click();
  await expect(tab).toHaveCount(0);
}

export async function hideSurfaces(page: Page): Promise<void> {
  // Hide the visible surfaces, retaining their tool instances. The isolated #panel page has its own real control, not the
  // product's surface controls: its visibility toggle directly collapses the harness region.
  const panel = page.locator('[data-region="panel"]:not([inert])');
  if (!await panel.count() && !await sessionCards(page).isVisible()) return;
  const harness = page.locator('[data-panel-harness]');
  if (await harness.count()) await harness.getByRole('button', { name: 'Hide panel', exact: true }).click();
  else {
    for (const name of await panel.locator('[data-surface]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')!))) await hideSurface(page, name);
    if (await sessionCards(page).isVisible()) await menu(applicationOf(page), 'panel.toggle');
  }
  await expect(panel).toHaveCount(0);
  await expect(sessionCards(page)).toBeHidden();
}

/** Whatever tools stand in the right sidebar hidden, their tabs kept; the cards have the place, where the window has it. */
export async function hideSideColumn(page: Page): Promise<void> {
  if (await sideColumn(page).count()) await sideColumn(page).getByRole('button', { name: 'Hide side column', exact: true }).click();
  await expect(sideColumn(page)).toHaveCount(0);
}

// The cards in their column. A tab that leaves them no room (their line stands over it) is hidden first; a narrow window
// with no tab in view opens them over the main area by their icon.
export async function showSessionCards(page: Page): Promise<Locator> {
  if (!await sessionCards(page).isVisible()) await hideSideColumn(page);
  if (!await sessionCards(page).isVisible()) await chooseSurface(page, 'Session cards');
  await expect(sessionCards(page)).toBeVisible();
  return sessionCards(page);
}

/** The cards over the tab in view, opened from the line that stands for them. */
export async function openCardsOver(page: Page): Promise<Locator> {
  if (!await cardsOver(page).count()) await cardsLine(page).click();
  await expect(cardsOver(page)).toBeVisible();
  return cardsOver(page);
}

// A card of the column by its title. One with nothing in it is not drawn: Now and Environment always are. Environment and
// Context fold and stand folded at first (`cards.open`, the device's); Agents and Background fold too, open by themselves
// while something of theirs runs; the others do not fold.
export type CardName = 'Now' | 'Waiting for you' | 'Blocked by auto mode' | 'Agents' | 'Made' | 'Pull requests' | 'Background' | 'Environment' | 'Context' | 'Connectors';
export const sessionCard = (page: Page, name: CardName): Locator => sessionCards(page).getByRole('region', { name, exact: true });
/** What a card's heading says at its right, folded too: "2 running · 1 done", "This Mac · main". */
export const cardHeading = (card: Locator): Locator => card.locator(':scope > h3 [data-part="right"]');
/** A folding card's own heading, the button whose `aria-expanded` is its fold. */
export const cardFold = (card: Locator): Locator => card.locator(':scope > h3 > button[aria-expanded]');

export async function unfoldSessionCard(page: Page, name: 'Environment' | 'Context' | 'Agents' | 'Background'): Promise<Locator> {
  await showSessionCards(page);
  const card = sessionCard(page, name);
  if (await cardFold(card).getAttribute('aria-expanded') !== 'true') await cardFold(card).click();
  await expect(cardFold(card)).toHaveAttribute('aria-expanded', 'true');
  return card;
}

export async function pinSurfaceForSessions(page: Page, name: string, pinned = true): Promise<void> {
  await openSurface(page, name);
  const icon = surfaceRow(page).getByRole('button', { name, exact: true });
  if (await icon.count()) await icon.click({ button: 'right' });
  else {
    await surfaceRow(page).getByRole('button', { name: 'More surfaces', exact: true }).click();
    const entry = page.getByRole('menuitem', { name, exact: true });
    await entry.focus();
    await entry.press('Shift+F10');
  }
  const action = page.getByRole('menuitem', { name: pinned ? 'Show in every session' : 'Keep only in this session', exact: true });
  if (await action.count()) await action.click();
  else {
    await expect(page.getByRole('menuitem', { name: pinned ? 'Keep only in this session' : 'Show in every session', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
  }
}

// The Artifacts tool's record view of one artifact in the right sidebar: what the tool shows once a row of its list is
// pressed, read from the list as it stands (the session's own artifacts, at first), else the whole library's.
async function openRecord(page: Page, artifactId: string): Promise<Locator> {
  await openSurface(page, 'Artifacts');
  const tool = surface(page, 'artifacts');
  const record = tool.locator(`[data-artifact-record="${artifactId}"]`);
  const list = tool.locator('[data-artifacts-list]');
  await expect(list.or(tool.locator('[data-artifact-record]'))).toBeVisible();
  if (await record.count()) return record;
  if (!await list.count()) await tool.getByRole('button', { name: 'Back to list', exact: true }).click();
  const row = list.locator(`[data-artifact-row][data-artifact-id="${artifactId}"]`);
  if (!await row.waitFor({ timeout: 1_500 }).then(() => true, () => false)) await list.getByRole('button', { name: 'All', exact: true }).click();
  await row.click();
  await expect(record).toBeVisible();
  return record;
}

const artifactTab = async (page: Page, artifactId: string): Promise<Locator> => mainTabById(page, `artifact:${await localRef(page)}:${artifactId}`);

async function openArtifactInMain(page: Page, artifactId: string): Promise<void> {
  const library = page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true });
  if (!await library.isVisible()) await menu(applicationOf(page), 'sidebar.toggle');
  await library.click();
  await page.locator(`[data-library] article[data-artifact-row="${artifactId}"]`).click();
  await expect(await artifactTab(page, artifactId)).toBeVisible();
}

// One artifact as a tab of its own in the right sidebar, opened from the Library: its body, `[data-artifact-tab]`. A session
// has to be shown: alone in the space of no session, the artifact's tab cannot leave the main area (Binding 3).
export async function openArtifactInPanel(page: Page, artifactId: string): Promise<Locator> {
  await openArtifactInMain(page, artifactId);
  return moveMainArtifactToPanel(page, artifactId);
}

// Replica tests deliberately keep a main editor while the Artifacts tool, shown in every session, holds an independent
// one. The tab in front of the main space before is in front after.
export async function openArtifactReplicaInPanel(page: Page, artifactId: string): Promise<Locator> {
  const selected = activeMainTab(page);
  const prior = await selected.count() ? await selected.getAttribute('data-tab-id') : null;
  const tab = await artifactTab(page, artifactId);
  if (!await tab.count()) await openArtifactInMain(page, artifactId);
  await pinSurfaceForSessions(page, 'Artifacts');
  const record = await openRecord(page, artifactId);
  if (prior !== null && await mainTabById(page, prior).count()) await mainTabById(page, prior).click();
  return record;
}

// An artifact's tab goes to the right sidebar as itself, its editor and its header with it, and never into the Artifacts
// tool (session tabs, Binding 1). Its body is `[data-artifact-tab]` in either place.
export async function moveMainArtifactToPanel(page: Page, artifactId: string): Promise<Locator> {
  await (await artifactTab(page, artifactId)).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to right sidebar', exact: true }).click();
  const body = page.locator(`[data-region="panel"]:not([inert]) [data-artifact-tab="${artifactId}"]`);
  await expect(body).toBeVisible();
  return body;
}

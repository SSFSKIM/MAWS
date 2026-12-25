// The sidebar for end-to-end tests (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md): two views, Attention
// first. A test that reaches a session's row does it in the Projects view, where every session of a project is: its
// project opens (one at a time) and, inside it, whichever folded list holds the row. The project comes from the session's
// own record (`session.list`), so a test names only the session. What needs the person is read in the Attention view
// (`needsRow`).
import { expect, type Locator, type Page } from '@playwright/test';
import { addressOf } from '../../src/shared/machine/address';
import type { MachineRef } from '../../src/shared/machine/ref';
import { addressed } from './address';
import { clickRevealed } from './hover';
import { activeMainTab, mainTabs } from './shell';

export const sidebarOf = (page: Page) => page.locator('[data-region="sidebar"]');

/**
 * Puts one of the sidebar's two views on screen; a search, which stands in place of both, is cleared first. The builds
 * before this sidebar, whose windows the cross-build check drives too, list the projects alone and have no switch.
 */
export async function showView(page: Page, view: 'Attention' | 'Projects'): Promise<void> {
  const sidebar = sidebarOf(page);
  const tab = sidebar.getByRole('tab', { name: view, exact: true });
  await expect(sidebar.getByTestId('sidebar-tree')).toBeVisible(); // drawn with the switch, once the sessions are read
  if ((await tab.count()) === 0) {
    const search = sidebar.getByRole('searchbox');
    if ((await search.count()) > 0 && (await search.inputValue()) !== '') await search.fill('');
    else if (view === 'Projects') return;
  }
  await expect(tab).toBeVisible();
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/** The heading of one of the Attention view's lists; its name is the list's, its count and what it adds. */
export const listHeading = (page: Page, list: 'Needs attention' | 'Working' | 'Snoozed' | 'Completed') => sidebarOf(page).getByRole('treeitem', { name: new RegExp(`^${list}, \\d`) });

/** A session's row under Needs attention, by its address; the Attention view has to show. It stands for no session that needs nothing. */
export const needsRow = (page: Page, address: string) => sidebarOf(page).locator(`[data-place="attention"][data-menu="session:${address}"]`);

// What the mark says while something waits for the person's answer (src/renderer/src/attention/glyph.ts). A session that
// only wrote to them, stopped on an error or came back from a snooze needs them too, and asks nothing.
const ASKS = /^(Needs approval|Question|Question waiting|Must read|Plan review|Task for you|Needs you(: .+)?)$/;

/**
 * A session's row under Needs attention while something waits for the person's answer, `asks` its mark's words. One whose
 * request is answered can stay under Needs attention for another reason, so "nothing waits any more" is this row gone.
 */
export const waitingRow = (page: Page, address: string, asks: string | RegExp = ASKS) => needsRow(page, address).filter({ has: page.getByRole('img', { name: asks, exact: true }) });

/**
 * The Attention view with every one of its lists open: each session it lists is on screen at once, whatever its project.
 * The pointer leaves the list, which holds still under it.
 */
export async function openEveryList(page: Page): Promise<void> {
  await showView(page, 'Attention');
  await openHeadings(page, sidebarOf(page).getByRole('tree', { name: 'Attention', exact: true }), ['list:attention', 'list:working', 'list:snoozed', 'list:quiet', 'list:completed']);
  await page.mouse.move(700, 400);
}

/** Opens the lists an open project folds: its snoozed sessions, the quiet ones inside them, and its completed ones. The pointer leaves the list. */
export async function openFolds(page: Page, project: Locator): Promise<void> {
  await openHeadings(page, project, ['fold:snoozed', 'fold:quiet', 'fold:completed']);
  await page.mouse.move(700, 400);
}

async function openHeadings(page: Page, within: Locator, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    const heading = within.locator(`[data-tree-id="${id}"]`);
    if ((await heading.count()) === 0) continue;
    if ((await heading.getAttribute('aria-expanded')) !== 'true') await heading.click();
    await expect(heading).toHaveAttribute('aria-expanded', 'true');
    await settled(page);
  }
}

/** The same row in either sidebar, for a scene that drives an earlier build's window too: there, the session's in its "Needs you" block. */
export async function waitingRowInEither(page: Page, address: string): Promise<Locator> {
  const earlier = sidebarOf(page).locator(`[data-needs-you="${address}"]`);
  await expect(sidebarOf(page).getByTestId('sidebar-tree')).toBeVisible({ timeout: 60_000 });
  if ((await sidebarOf(page).getByRole('tablist', { name: 'Sidebar view' }).count()) === 0) return earlier;
  await showView(page, 'Attention');
  return waitingRow(page, address);
}

// The row of a project, by name (a machine's own row included, named after the machine: P5 O6 M5). The row holds its sessions once expanded.
export const projectRow = (page: Page, name: string) => sidebarOf(page).locator(`[data-kind="project"][aria-label="${name}"]`);
// The project row's own line (the row itself also holds its expanded sessions): what a click toggles and a hover reveals.
export const projectLine = (row: Locator) => row.locator('[data-project-line]');

// An expanding or collapsing project moves what sits below it (300 ms): the motion is finished at once, so a row's box is
// where it stays (a hidden window, which some specs use, may not run it at all). Only the sidebar's finite animations:
// a spinner or a shimmer never ends, and finishing it throws. Until the motion's own time is up the body keeps the height
// it opened to, over whatever a list opened inside it adds (`ui/disclosure.tsx`), so that is waited for too.
async function settled(page: Page): Promise<void> {
  await page.evaluate(() => {
    const animations = document.querySelector('[data-region="sidebar"]')?.getAnimations({ subtree: true }) ?? [];
    for (const animation of animations) if (Number.isFinite(animation.effect?.getComputedTiming().endTime)) animation.finish();
  });
  await page.waitForFunction(() => document.querySelector('[data-region="sidebar"] [data-kind="project"] > [role="group"][style*="overflow"]') === null);
}

// Every project row on screen: the Projects view, with the list's "Show more" pressed when it shows.
export async function showProjectList(page: Page): Promise<void> {
  await showView(page, 'Projects');
  const more = sidebarOf(page).locator('[data-tree-id="more-projects"]');
  if ((await more.count()) > 0) await more.click();
}

// A click opens or closes the row as the sidebar sees it at that moment (`Sidebar.tsx`, `toggleProject`). Right after a
// launch the sidebar draws every project closed until how it was left is read (`sidebar/view.ts`), and that may open this
// very row between the read and the click, which then closes it again. So a click follows only a read that says collapsed, and the row is read back until it holds expanded; a click the restored state overtook is
// made again from a fresh read (a click is a discrete event, whose toggle React renders before the event's dispatch
// returns to Playwright, so the read-back does not race the click it follows).
// P5 O3-B: `rowOf` may locate the row afresh at each try (sidebarRow's, whose key can change under it), and the row
// expanded is returned; a row that never holds expanded is named with every project row then on the list (its tree
// id and state), so a failure says whether the row was there and collapsing, or gone.
async function expandRow(page: Page, rowOf: Locator | (() => Promise<Locator>)): Promise<Locator> {
  const locate = async () => (typeof rowOf === 'function' ? await rowOf() : rowOf);
  let row = await locate();
  try {
    await expect(async () => {
      row = await locate();
      if ((await row.getAttribute('aria-expanded', { timeout: 1_000 })) !== 'true') await projectLine(row).click({ timeout: 1_000 });
      await expect(row).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
    }).toPass({ timeout: 10_000 });
  } catch (error) {
    const rows = await sidebarOf(page).locator('[data-kind="project"]').evaluateAll((els) => els.map((el) => `${el.getAttribute('data-tree-id')} ${el.getAttribute('aria-expanded')}`)).catch(() => []);
    throw new Error(`${row} did not hold expanded; the project rows: ${rows.join('; ') || 'none'}`, { cause: error });
  }
  await settled(page);
  return row;
}

// Expands a project in place by its name on the list.
export async function openProject(page: Page, name: string): Promise<void> {
  await selectDiscoveredProject(page, name);
  await showProjectList(page);
  await expandRow(page, projectRow(page, name));
}

// Closes a project by its name, then leaves the pointer in the main region: on
// the row's line the hover swaps the counts for the row's buttons.
export async function closeProject(page: Page, name: string): Promise<void> {
  await showProjectList(page);
  const row = projectRow(page, name);
  if ((await row.getAttribute('aria-expanded')) === 'true') await projectLine(row).click();
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  await settled(page);
  await page.mouse.move(700, 400);
}

// The "+" on a project's row, revealed on hover: New chat in that project. The click makes the session first (a round
// trip to main) and only then goes to its space, where its tab is the selected one, so this returns once it is: a step
// taken before it would land in the space it leaves (the library's, seen on 2026-10-30). The pointer
// leaves the list, which under it holds back a session it did not start itself, as one started over the raw bridge.
export async function newChatIn(page: Page, name: string): Promise<void> {
  await selectDiscoveredProject(page, name);
  await showProjectList(page);
  const row = projectRow(page, name);
  const before = new Set(await mainTabs(page).getByRole('tab').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('data-tab-id'))));
  await clickRevealed(projectLine(row), row.getByRole('button', { name: `New chat in ${name}`, exact: true }));
  await expect
    .poll(async () => {
      const id = await activeMainTab(page).evaluateAll((tabs) => tabs[0]?.getAttribute('data-tab-id') ?? null);
      return id !== null && id.startsWith('session:') && !before.has(id);
    }, { message: `the new chat in ${name} is the selected tab` })
    .toBe(true);
  await page.mouse.move(700, 400);
}

export type SessionMatch = string | { appSessionId: string };

// Inside an open project: what "Show more" holds back, and the folded lists in the order they are drawn
const INSIDE = ['more:top', 'fold:snoozed', 'more:snoozed', 'fold:quiet', 'more:quiet', 'fold:completed', 'more:completed'];
const ATTENTION = ['list:attention', 'list:working', 'more:working', 'list:snoozed', 'more:snoozed', 'list:quiet', 'more:quiet', 'list:completed', 'more:completed'];

// The row of a session, its project opened first (which closes the one that was open) and the folded list that holds it. A
// session of this machine's with no project is reached in the Attention view, which lists it whatever folder it ran in.
// P5 O6 M4: `machine` names another machine's session, read through the raw bridge on that machine (a `{ appSessionId }` match is then that machine's bare id).
export async function sidebarRow(page: Page, match: SessionMatch, machine?: MachineRef): Promise<Locator> {
  const read = () =>
    page.evaluate(async ([match, machine]) => {
      const on = (machine ?? undefined) as never;
      const [sessions, projects] = await Promise.all([window.maws.invoke('session.list', { includeArchived: true }, on), window.maws.invoke('session.projects.list', undefined, on)]);
      if (!sessions.ok || !projects.ok) throw new Error('session.list or session.projects.list failed');
      const record = sessions.value.sessions.find((r) => (typeof match === 'string' ? r.title.text === match : r.appId === match.appSessionId));
      if (!record) throw new Error(`no session ${JSON.stringify(match)}`);
      const project = projects.value.projects.find((p) => p.id === record.projectId);
      if (project?.discovered && !project.hidden) {
        const added = await window.maws.invoke('session.projects.add', { directory: project.directory }, on);
        if (!added.ok) throw new Error(added.error.message);
      }
      return project ? { id: project.id, org: project.org?.key ?? null } : null;
    }, [match, machine ?? null] as const);
  // The page's tree ids hold addresses; the raw bridge answered bare ids. P5 O6 M5: a project's row is keyed by its org
  // project's key, or by its address until its machine has derived one, which lands just after the project is made (so
  // the read is made again until the row it names shows); another machine's session of no project sits in that machine's own row.
  const address = async (id: string) => (machine === undefined ? addressed(page, id) : addressOf(machine, id));
  // P5 O3-B (terminal-take-over.ts:26, a flake of after-set 2 on 67ccfdd35, run 40807073983): a project just added
  // (above) is re-keyed from its address to its org project's key when its machine derives one, as a new row,
  // collapsed, and a project whose machine never derives one (a stub source's) keeps its address; so the row is located
  // afresh from a new read at each try, and never by a key an earlier read gave.
  const locate = async () => {
    const bare = await read();
    const keys = bare === null ? [`machine:${machine!}`] : [...(bare.org === null ? [] : [bare.org]), await address(bare.id)];
    await showProjectList(page);
    return sidebarOf(page).locator(keys.map((key) => `[data-kind="project"][data-tree-id="p:${key}"]`).join(', '));
  };
  const rowIn = async (within: Locator) =>
    typeof match === 'string' ? within.getByRole('treeitem', { name: match, exact: true }) : within.locator(`[role="treeitem"][data-menu="session:${await address(match.appSessionId)}"]`);
  if (machine === undefined && (await read()) === null) {
    await showView(page, 'Attention');
    const lists = sidebarOf(page).getByRole('tree', { name: 'Attention', exact: true });
    const row = await rowIn(lists);
    await reveal(page, row, lists, ATTENTION);
    return row;
  }
  let project = sidebarOf(page).locator('[data-kind="project"]').first();
  await expect(async () => {
    project = await locate();
    await expect(project).toHaveCount(1, { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  project = await expandRow(page, locate);
  const row = await rowIn(project);
  await reveal(page, row, project, INSIDE);
  return row;
}

/**
 * What the sidebar shows at this moment, for the error of a row that never came: how many projects it lists, the open one
 * and the headings of the lists drawn with their states, the sessions drawn, and whether the pointer or the keyboard is in
 * the lists, which hold still under either (src/renderer/src/sidebar/hold.ts).
 */
export async function sidebarShows(page: Page): Promise<string> {
  return page.evaluate(() => {
    const lists = document.querySelector('[data-testid="sidebar-tree"]');
    if (lists === null) return 'the sidebar draws no list';
    const idOf = (el: Element | null | undefined) => el?.getAttribute('data-tree-id') ?? null;
    const headings = Array.from(lists.querySelectorAll('[data-tree-id][aria-expanded]')).filter((el) => el.getAttribute('data-kind') !== 'project' || el.getAttribute('aria-expanded') === 'true');
    const sessions = Array.from(lists.querySelectorAll('[role="treeitem"][data-menu^="session:"]')).map(idOf);
    const keyboard = lists.contains(document.activeElement) ? `on ${idOf(document.activeElement?.closest('[data-tree-id]')) ?? 'the lists'}` : 'elsewhere';
    return [
      `${lists.querySelectorAll('[data-kind="project"]').length} projects listed`,
      `headings [${headings.map((el) => `${idOf(el)} ${el.getAttribute('aria-expanded')}`).join('; ')}]`,
      `${sessions.length} sessions drawn [${sessions.slice(0, 12).join('; ')}]`,
      `the pointer ${lists.matches(':hover') ? 'over the lists' : 'elsewhere'}`,
      `the keyboard ${keyboard}`,
    ].join(', ');
  });
}

// Opens the folded lists and presses the "Show more"s of `within`, in the order given, until the row is drawn
async function reveal(page: Page, row: Locator, within: Locator, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    if ((await row.count()) > 0) return;
    const item = within.locator(`[data-tree-id="${id}"]`);
    if ((await item.count()) === 0 || (await item.getAttribute('aria-expanded')) === 'true') continue;
    await item.click();
    await settled(page);
  }
}

// A test deliberately navigating a discovered folder makes the same selection as Add project. Pure-discovery
// assertions do not call this helper; those must still prove the folder stays out until chosen.
async function selectDiscoveredProject(page: Page, name: string): Promise<void> {
  await page.evaluate(async (name) => {
    const result = await window.maws.invoke('session.projects.list', undefined);
    if (!result.ok) throw new Error(result.error.message);
    const project = result.value.projects.find((p) => p.name === name);
    if (project?.discovered && !project.hidden) {
      const added = await window.maws.invoke('session.projects.add', { directory: project.directory });
      if (!added.ok) throw new Error(added.error.message);
    }
  }, name);
}

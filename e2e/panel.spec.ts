// C8a's panel host end to end (C8a execution document, acceptance item 2), run by `pnpm e2e:panel` over the harness
// build. The product's cases run the app, not the harness (`MAWS_HARNESS=0`, since `pnpm e2e:panel` runs under
// MAWS_HARNESS=1 and a launch inherits the runner's environment); one case runs the `#panel` page, over the harness
// scenario's two sessions (ruling O1), so that main's read model knows A and B and accepts their panel keys. The product
// host's cases run the product over a scenario derived from C5's nine-sessions.json.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import type { PanelHarnessApi } from '../src/renderer/src/harness/panel/api';
import { addressed } from './support/address';
import { launchMaws, test, type MawsLaunch } from './support/launch';
import { sidebarRow } from './support/sidebar';
import { CHARTER, panelScenario, scratchRepository, SIDEBAR_DRAG } from './support/panel-support';
import type { AppSessionId } from '@shared/graph/ids'; // P4-B3
import { closeScene, launchScene, scratchProject, show, type Scene } from './support/maws-tools'; // P4-B3: the split's float
import { seedTranscript, transcript } from './support/side-replay'; // P4-B3
import { mainTabs, openSurface, sessionCards, sideColumn, sideGroup, sideTab, surface, surfaceRow, unfoldSessionCard } from './support/shell';

const DIR_A = '/tmp/maws-harness/a'; // session A's directory in the harness scenario
const SCENARIO = 'stub:test/fixtures/panel/harness-sessions.json';
test.use({ mawsEnv: { MAWS_HARNESS: '0', MAWS_SESSION_SOURCE: SCENARIO, MAWS_SCENARIO_CLOCK: 'manual' } });
test.beforeAll(() => mkdirSync(DIR_A, { recursive: true }));

interface Pty {
  label: string;
  appSessionId: string;
  pid: number;
  alive: boolean;
  offset: number;
}

const ptys = (page: Page) =>
  page.evaluate(async () => {
    const result = await window.maws.invoke('pty.list', undefined);
    return (result.ok ? result.value.ptys : []) as unknown as Pty[];
  });

const panelA = async (page: Page) =>
  page.evaluate(async (key) => {
    const result = await window.maws.invoke('layout.get', { key: key as 'regions' });
    return result.ok ? (result.value.value as { tabs: { id: string }[] } | null) : null;
  }, `panel.${await addressed(page, 'A')}`);

// C8a's ruling on the product's pty adoption (2026-09-29): after a renderer reload the restored Terminal tab reattaches
// to the shell that kept running in the PTY host, and no second shell is started under its label.
test('a restored Terminal tab reattaches to its running shell after a renderer reload', async ({ maws }) => {
  const { page } = maws;
  const panel = page.locator('[data-region="panel"]');
  await (await sidebarRow(page, 'Harness A')).click();
  // UX2: tools open from the chrome icon row, not a cross-tool tab strip.
  await openSurface(page, 'Terminal');

  const shellsOfA = async () => (await ptys(page)).filter((pty) => pty.appSessionId === 'A' && pty.alive);
  await expect.poll(shellsOfA, { timeout: 15_000, message: 'a shell for session A' }).toHaveLength(1);
  const [{ label, pid }] = await shellsOfA();
  await expect(panel.locator(`[data-tab-id="${label}"]`)).toBeVisible();
  // The tab reaches layout.json (C5's 250 ms write), so the reload restores it.
  await expect.poll(async () => (await panelA(page))?.tabs.map((tab) => tab.id) ?? []).toContain(label);

  await page.reload();
  await expect(panel.locator(`[data-tab-id="${label}"]`)).toBeVisible({ timeout: 15_000 });
  const terminal = panel.locator('[data-terminal-id]');
  await expect(terminal).toBeVisible({ timeout: 15_000 });

  // Reattached, not failed: without the re-adoption the tab asks the PTY host for a new shell under its label, which
  // the host refuses (the old one still runs), and the tab shows the failure in its status bar.
  await expect(panel.getByRole('status', { name: 'terminal status' })).toHaveCount(0);
  // Keys typed into the restored tab reach the same shell: its pty echoes the command and prints its result.
  const command = 'echo PANEL-RELOAD-$((6*7))';
  const before = (await ptys(page)).find((pty) => pty.label === label)!.offset;
  await terminal.locator('.xterm-screen').click();
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => ((await ptys(page)).find((pty) => pty.label === label)?.offset ?? 0) - before, { message: 'the shell echoes and answers' })
    .toBeGreaterThanOrEqual(command.length + 'PANEL-RELOAD-42'.length);

  const after = (await ptys(page)).filter((pty) => pty.label === label);
  expect(after, 'one pty under the tab’s label').toHaveLength(1);
  expect(after[0]).toMatchObject({ pid, alive: true });
  expect((await ptys(page)).filter((pty) => pty.appSessionId === 'A'), 'no second shell for the session').toHaveLength(1);
  expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
});

// ---- the #panel harness ---------------------------------------------------------------------------------------------------

const HARNESS_ENV = { MAWS_HARNESS: '1', MAWS_SESSION_SOURCE: SCENARIO };

type PanelWindow = { __maws_harness?: { page?: string; panel?: PanelHarnessApi } };
type Method = { [M in keyof PanelHarnessApi]: PanelHarnessApi[M] extends (...args: never[]) => unknown ? M : never }[keyof PanelHarnessApi];

// The `#panel` page driven through `window.__maws_harness.panel`.
class PanelPage {
  constructor(readonly maws: MawsLaunch) {}

  get page(): Page {
    return this.maws.page;
  }
  get region() {
    return this.page.locator('[data-region="panel"]');
  }

  // The window opens on the harness entry's default page; `#panel` is a hash route whose page assigns
  // `window.__maws_harness.panel` on mount. `ready()` resolves once the layout store has read layout.json.
  static async open(maws: MawsLaunch): Promise<PanelPage> {
    const panel = new PanelPage(maws);
    await panel.page.waitForFunction(() => (window as unknown as PanelWindow).__maws_harness !== undefined, null, { timeout: 15_000 });
    await panel.page.evaluate(() => (location.hash = '#panel'));
    await panel.page.waitForFunction(() => (window as unknown as PanelWindow).__maws_harness?.page === 'panel', null, { timeout: 15_000 });
    await panel.call('ready');
    await panel.call('hydrated');
    return panel;
  }

  call<M extends Method>(method: M, ...args: Parameters<PanelHarnessApi[M]>): Promise<Awaited<ReturnType<PanelHarnessApi[M]>>> {
    return this.page.evaluate(
      ([method, args]) => ((window as unknown as PanelWindow).__maws_harness!.panel![method] as (...a: unknown[]) => unknown)(...args),
      [method, args] as const,
    ) as Promise<Awaited<ReturnType<PanelHarnessApi[M]>>>;
  }

  ids = async (): Promise<string[]> => (await this.call('tabs')).map((tab) => tab.id);

  expectQuietConsole(): void {
    expect(this.maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
  }
}

// ---- the product host over a scenario derived from C5's records (M4) --------------------------------------------------------

// The app's menu item by id, as C5's smoke clicks it.
async function menu(app: ElectronApplication, id: string): Promise<void> {
  const clicked = await app.evaluate(({ Menu }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (!item?.enabled) return false;
    item.click();
    return true;
  }, id);
  expect(clicked, `menu item ${id} exists and is enabled`).toBe(true);
}

// The product app over nine-sessions.json copied with *Charter + research* pointed at a scratch repository.
// A Files case may point one more session at that real root instead of a recorded, nonexistent probe directory.
// UX wave U6b-4a: `env`, more of the launch's environment; the body is told the scratch repository's real path.
async function withScenario(body: (maws: MawsLaunch, panel: Locator, repo: string) => Promise<void>, { filesFor, env = {} }: { filesFor?: string; env?: Record<string, string> } = {}): Promise<void> {
  const repo = scratchRepository();
  const dir = mkdtempSync(join(tmpdir(), 'maws-panel-scenario-'));
  let maws: MawsLaunch | null = null;
  try {
    const scenario = panelScenario(dir, repo.dir);
    if (filesFor) {
      const fixture = JSON.parse(readFileSync(scenario, 'utf8')) as { sessions: { title: { text: string }; directory: string }[] };
      const session = fixture.sessions.find((record) => record.title.text === filesFor);
      if (!session) throw new Error(`Files fixture has no session ${filesFor}`);
      session.directory = repo.dir;
      writeFileSync(scenario, JSON.stringify(fixture, null, 2));
    }
    maws = await launchMaws({ env: { MAWS_SESSION_SOURCE: `stub:${scenario}`, MAWS_SCENARIO_CLOCK: 'manual', MAWS_HARNESS: '0', ...env } });
    await body(maws, maws.page.locator('[data-region="panel"]'), realpathSync(repo.dir));
  } finally {
    await maws?.cleanup();
    repo.cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
}

const tabNamed = (title: string) => new RegExp(`^${title.replace(/[+]/g, '\\+')}`);

test.describe('the product host over a scenario derived from C5’s records', () => {
  // Session tabs, Binding 2 and 4, and the right sidebar's design (2026-12-23), Binding 1: the cards are the shown session's,
  // whatever tab of its space is in front; another session's conversation in front in its place has none beside it, and has
  // its own in its own space. A tab of no session earns neither cards nor a reserved column.
  test('the cards are the shown session’s, whatever tab of its space is in front: a guest’s conversation alone brings none, and a tab of no session earns neither cards nor a reserved column', async () => {
    const logs = mkdtempSync(join(tmpdir(), 'maws-open-in-'));
    const log = join(logs, 'open.log');
    const logged = () => readFileSync(log, { encoding: 'utf8', flag: 'a+' });
    await withScenario(async (maws, panel, repo) => {
      const { page, app } = maws;
      const cardsIcon = surfaceRow(page).getByRole('button', { name: 'Session cards', exact: true });
      // UX2: a tab where no session is open earns neither cards nor an empty right column.
      await expect(page.getByTestId('sidebar-tree')).toBeVisible({ timeout: 15_000 });
      await menu(app, 'diagnostics.open');
      await expect(mainTabs(page).getByRole('tab', { name: /^Diagnostics/ })).toHaveAttribute('aria-selected', 'true');
      await expect(sessionCards(page)).toHaveCount(0);
      await expect.poll(async () => (await panel.boundingBox())?.width ?? 0).toBe(0);
      await expect(cardsIcon).toBeDisabled();
      await menu(app, 'tab.close');

      await (await sidebarRow(page, CHARTER)).click();
      const environment = await unfoldSessionCard(page, 'Environment');
      await expect(environment).toContainText('⎇ main');
      // UX2 embeds push state without changing the real Source control route or its trust boundary (A-28). The word cut
      // (P39): the row draws its marks, its sentence its name and tooltip.
      const openScm = environment.getByRole('button', { name: '1 ahead of origin/main', exact: true });
      await expect(openScm).toHaveText('↑1');
      await expect(openScm).toHaveAccessibleDescription('Open Source control');
      await expect(environment).toContainText('Trust this folder to see PR state');
      // the repository's own change, read by the real git service
      await expect(environment.getByTestId('change-line')).toHaveText('+1 −0 · 2 files');

      // UX wave U6b-4a (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4a-open-in.md, A1, A2): the apps found (the seam's Zed
      // and VS Code), then Terminal and Finder; a row hands the session's working folder, by the real path the daemon admits,
      // to the app (the open log's line).
      await test.step('Open in, in the title bar and in a session row’s menu, hands the working folder to the app chosen', async () => {
        await surfaceRow(page).getByRole('button', { name: 'More surfaces', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Session actions', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Open in', exact: true }).click();
        const apps = page.getByRole('menu').filter({ has: page.getByRole('menuitem', { name: 'Finder', exact: true }) });
        await expect(apps.getByRole('menuitem')).toHaveText(['VS Code', 'Zed', 'Terminal', 'Finder']);
        await apps.getByRole('menuitem', { name: 'VS Code', exact: true }).click();
        await expect.poll(logged).toBe(`open-in vscode ${repo}\n`);
        await expect(page.getByRole('menu')).toHaveCount(0);

        await (await sidebarRow(page, CHARTER)).click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Open in', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Finder', exact: true }).click();
        await expect.poll(logged).toBe(`open-in vscode ${repo}\nopen-in finder ${repo}\n`);
        await expect(page.getByRole('menu')).toHaveCount(0);
      });

      // A tab opened in the session's space takes the chat's place, and the cards stay, still of that session.
      await menu(app, 'diagnostics.open');
      await expect(mainTabs(page).getByRole('tab', { name: /^Diagnostics/ })).toHaveAttribute('aria-selected', 'true');
      await expect(sessionCards(page)).toBeVisible();
      await expect(environment).toContainText('⎇ main');
      await expect.poll(async () => (await panel.boundingBox())?.width ?? 0).toBe(0);
      await expect(cardsIcon).toBeEnabled();
      await expect(surfaceRow(page).getByRole('button', { name: 'Review', exact: true })).toBeEnabled();
      await menu(app, 'tab.close');
      await expect(sessionCards(page)).toBeVisible();

      // the other session as a guest, in front in the chat's place: beside it the cards would read as that session's
      await (await sidebarRow(page, SIDEBAR_DRAG)).click({ modifiers: ['Meta'] });
      await expect(mainTabs(page).getByRole('tab', { name: tabNamed(SIDEBAR_DRAG) })).toHaveAttribute('aria-selected', 'true');
      await expect(sessionCards(page), 'a guest’s conversation alone brings no cards').toHaveCount(0);
      await expect(cardsIcon).toBeDisabled();
      // and in the other half of a split, the keyboard's place: the cards are the shown one's again
      await menu(app, 'pane.split');
      const guest = mainTabs(page).getByRole('tablist', { name: 'Right pane tabs' }).getByRole('tab', { name: tabNamed(SIDEBAR_DRAG) });
      await expect(guest).toBeVisible();
      await guest.click();
      await unfoldSessionCard(page, 'Environment');
      await expect(environment).toContainText('⎇ main');

      await (await sidebarRow(page, SIDEBAR_DRAG)).click(); // its own space, its own cards
      await unfoldSessionCard(page, 'Environment');
      await expect(environment).toContainText(/This folder is no longer there|Not a git repository|Git could not be read/); // its recorded folder, wherever this runs
      await expect(environment).not.toContainText('⎇');
      await expect(environment.getByRole('button', { name: '1 ahead of origin/main', exact: true })).toHaveCount(0);

      await (await sidebarRow(page, CHARTER)).click();
      await unfoldSessionCard(page, 'Environment');
      await expect(environment).toContainText('⎇ main');
      await guest.click();
      await menu(app, 'diagnostics.open');
      await expect(mainTabs(page).getByRole('tablist', { name: 'Right pane tabs' }).getByRole('tab', { name: /^Diagnostics/ })).toHaveAttribute('aria-selected', 'true');
      // #692: the other pane still shows the chat, so the column stays beside it and speaks of it, not of the focused tab.
      await expect(sessionCards(page)).toBeVisible();
      await expect(environment).toContainText('⎇ main');
      await expect(cardsIcon).toBeEnabled();
      await expect.poll(async () => (await panel.boundingBox())?.width ?? 0).toBe(0);
      await expect(surfaceRow(page).getByRole('button', { name: 'Review', exact: true })).toBeEnabled();
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    }, { env: { MAWS_E2E_OPEN_LOG: log, MAWS_E2E_OPEN_IN_APPS: 'zed,vscode' } }).finally(() => rmSync(logs, { recursive: true, force: true }));
  });
});

// ---- P3-G: the floating session card (the P3-G execution document, M1; acceptance 1 to 5 and 7) ----------------------------

// The element's right and bottom gaps to `within`'s right and bottom edges, in px.
async function cornerIn(of: Locator, within: Locator): Promise<{ right: number; bottom: number }> {
  const [region, box] = [(await within.boundingBox())!, (await of.boundingBox())!];
  return { right: Math.round(region.x + region.width - (box.x + box.width)), bottom: Math.round(region.y + region.height - (box.y + box.height)) };
}
// The accessible name of the element right after `button`, in its row.
const nextControl = (button: Locator) => button.evaluate((el) => el.nextElementSibling?.getAttribute('aria-label') ?? null);

const USAGE = 'Usage reset countdown'; // nine-sessions.json: its turn ends at 8 s on the scenario clock
const USAGE_ID = 'app-59505fdc';

async function advanceTo(app: ElectronApplication, ms: number): Promise<void> {
  await app.evaluate((_electron, ms) => {
    const scenario = (globalThis as { __maws_scenario?: { advanceTo(ms: number): unknown } }).__maws_scenario;
    if (!scenario) throw new Error('no scenario clock');
    return scenario.advanceTo(ms); // M5b fix round 2: on the daemon shape a relay to mawsd, awaited (D11)
  }, ms);
}

// A pointer drag of `element` from its centre by `dx`, `dy` px (pointer capture, as a person drags it). The press waits
// for the element to hold still and for its centre to reach it: a card just floated settles its height once after its
// content shows, and a hosted Mac read the corner's box before that, 29 px above where it came to rest, so the press
// fell on the tool behind the card and the drag did nothing (instrumented hosted run 40647343005, 1 miss in 12).
async function dragBy(page: Page, element: Locator, dx: number, dy = 0): Promise<void> {
  const seen: { centre: [number, number] | null } = { centre: null };
  await expect
    .poll(async () => {
      const box = await element.boundingBox();
      const centre: [number, number] | null = box && [box.x + box.width / 2, box.y + box.height / 2];
      const still = centre !== null && seen.centre !== null && centre[0] === seen.centre[0] && centre[1] === seen.centre[1];
      seen.centre = centre;
      if (!still) return 'moving';
      return element.evaluate((el, [x, y]) => (el.contains(document.elementFromPoint(x, y)) ? 'reached' : `covered by ${document.elementFromPoint(x, y)?.outerHTML.slice(0, 120)}`), centre!);
    }, { message: 'the element holds still and its centre reaches it' })
    .toBe('reached');
  const [x, y] = seen.centre!;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

test.describe('the floating session card (P3-G)', () => {
  test('the divider, ⌥⌘B, the Float button, Close, the bar and Dock; one composer; over a DOM tool', async () => {
    test.setTimeout(120_000);
    await withScenario(async (maws, panel) => {
      const { page, app } = maws;
      const usageId = await addressed(page, USAGE_ID); // the page's composer and Session info name the session's address
      const main = page.locator('[data-region="main"]');
      const card = panel.getByRole('region', { name: 'Session card' });
      // UX wave U10b (O-43, §F.4): Close leaves the bar, the composer's box alone with Open conversation and Hide chat
      const bar = panel.getByRole('region', { name: 'Chat' });
      const openConversation = bar.getByRole('button', { name: 'Open conversation' });
      const showChat = panel.getByRole('button', { name: 'Show chat' });
      const composers = page.locator(`section[data-composer="${usageId}"]`);
      const divider = panel.getByRole('separator', { name: 'Resize right panel' });
      const mainWidth = () => main.evaluate((el) => el.getBoundingClientRect().width);

      await (await sidebarRow(page, USAGE)).click();
      // UX2 optional surfaces: the divider and Float controls belong to an explicitly opened tool, not resting cards.
      await openSurface(page, 'Files');
      await expect(main.getByRole('textbox', { name: 'Message' })).toBeVisible();

      await test.step('acceptance 1: 39 px past the maximum leaves the panel at its maximum; 40 px floats it', async () => {
        const max = Number(await divider.getAttribute('aria-valuemax'));
        const width = Number(await divider.getAttribute('aria-valuenow'));
        await dragBy(page, divider, -(max - width) - 39);
        await expect(divider).toHaveAttribute('aria-valuenow', String(max));
        await expect(card).toHaveCount(0);
        await dragBy(page, divider, -40);
        await expect(card).toBeVisible();
        await expect(card.getByRole('heading', { name: USAGE })).toBeVisible();
        await expect(card.locator('[data-transcript-scroller]')).toBeVisible();
        await expect(card.getByRole('textbox', { name: 'Message' })).toBeVisible();
        await expect(main).toHaveAttribute('inert', '');
        expect(await mainWidth(), 'the main region at 0 px').toBe(0);
        await expect(divider, 'no divider while floating').toHaveCount(0);
      });

      await test.step('acceptance 5: the card is the session’s one composer, and it has the keyboard', async () => {
        await expect(composers).toHaveCount(1);
        await expect(card.locator(`section[data-composer="${usageId}"]`)).toHaveCount(1);
        await expect(card.getByRole('textbox', { name: 'Message' })).toBeFocused();
      });

      await test.step('acceptance 2: ⌥⌘B and the Float button dock a floating panel and float a docked one', async () => {
        // The menu item by id: Playwright's synthetic Meta+Alt+B reaches the page, never the macOS menu's key equivalent
        // (tried here at M1's review: the card stayed up), as shell.spec.ts notes for every menu chord
        await menu(app, 'panel.float');
        await expect(card).toHaveCount(0);
        await expect(main).not.toHaveAttribute('inert', '');
        await menu(app, 'panel.float');
        await expect(card).toBeVisible();
        await panel.getByRole('button', { name: 'Dock session', pressed: true }).click(); // the header's Float, pressed
        await expect(card).toHaveCount(0);
        await panel.getByRole('button', { name: 'Float conversation over surface' }).click();
        await expect(card).toBeVisible();
      });

      await test.step('acceptance 3 and 2: Close leaves the bar; ⌥⌘B and Open conversation reopen the card; a turn ending behind the bar marks it', async () => {
        await card.getByRole('button', { name: 'Close session card' }).click();
        await expect(card).toHaveCount(0);
        await expect(openConversation).toHaveAccessibleDescription(USAGE); // the session's title, its tip (board ticket 815)
        expect(await cornerIn(bar, panel)).toEqual({ right: 16, bottom: 16 });
        await expect(composers, 'the compact composer remains usable').toHaveCount(1);
        await bar.getByRole('textbox', { name: 'Message' }).fill('Continue from the compact composer');
        await menu(app, 'panel.float');
        await expect(card).toBeVisible();
        await expect(card.getByRole('textbox', { name: 'Message' })).toHaveText('Continue from the compact composer');
        await card.getByRole('textbox', { name: 'Message' }).fill('');
        await card.getByRole('button', { name: 'Close session card' }).click();
        await expect(openConversation.locator('[data-session-mark="unread"]')).toHaveCount(0);
        await advanceTo(app, 8000);
        await expect(openConversation.locator('[data-session-mark="unread"]')).toHaveCount(1);
        await openConversation.click();
        await expect(card).toBeVisible();
        await expect(bar).toHaveCount(0);
      });

      await test.step('Hide chat: Show chat directly before the float control, which keeps its label; ⌥⌘B opens the card', async () => {
        await card.getByRole('button', { name: 'Close session card' }).click();
        await expect(openConversation).toBeFocused();
        await bar.getByRole('button', { name: 'Hide chat' }).click();
        await expect(bar).toHaveCount(0);
        await expect(showChat).toBeFocused();
        expect(await nextControl(showChat)).toBe('Open session card');
        await menu(app, 'panel.float');
        await expect(card).toBeVisible();
        await expect(card.getByRole('textbox', { name: 'Message' })).toBeFocused();
        await expect(showChat).toHaveCount(0);
      });

      await test.step('acceptance 7: over a DOM tool the card floats 16 px from the panel’s right and bottom edges', async () => {
        // UX wave U8b (M2): Session info comes into view in place of Files (still a tab), so one tool is behind the card.
        await openSurface(page, 'Session info');
        await expect(surface(page, 'files')).toHaveCount(0);
        await expect(panel.locator(`[data-session-info="${usageId}"]`)).toBeVisible();
        await expect(card).toBeVisible();
        // P4-B3 (parent Decision Log 15.7): the card sits at the panel body's bottom right (it sat at the bottom left)
        const near = () => cornerIn(card, panel);
        // The region's 1 px border is on its left, outside the card's side
        expect(await near()).toEqual({ right: 16, bottom: 16 });
        await openSurface(page, 'Files');
        await expect(surface(page, 'session-info')).toHaveCount(0);
        await expect(surface(page, 'files').getByRole('tree')).toBeVisible();
        await expect(surface(page, 'files').getByRole('treeitem').first(), 'the real scratch root renders behind the card').toBeVisible();
        expect(await near()).toEqual({ right: 16, bottom: 16 });
        // M1 review: at its largest (its top edge dragged to the window's top) the card stops 16 px under the tool body's
        // top, so the strip above it and its controls stay clear. UX wave U8b (M2): the strip is the column's tab strip
        // (Files registers no header row), the body its group's tab panel.
        const handle = card.locator('[data-card-resize="top-left"]'); // P4-B3: the corner mirrored with the card
        const from = (await handle.boundingBox())!;
        await dragBy(page, handle, -2000, 1 - from.y);
        const [strip, body, box] = [
          (await sideGroup(page, 'upper').locator('[data-side-strip]').boundingBox())!,
          (await surface(page, 'files').getByRole('tabpanel').boundingBox())!,
          (await card.boundingBox())!,
        ];
        expect(Math.round(box.y - body.y), 'the card’s top 16 px under the tool body’s').toBe(16);
        expect(box.y, 'the card below the strip').toBeGreaterThan(strip.y + strip.height);
        await surfaceRow(page).getByRole('button', { name: 'More surfaces', exact: true }).click({ trial: true }); // nothing covers it
        expect(await near()).toEqual({ right: 16, bottom: 16 });
      });

      await test.step('acceptance 4: Dock restores the column at its width, and the main pane’s composer has the keyboard', async () => {
        await card.getByRole('button', { name: 'Dock session' }).click();
        await expect(card).toHaveCount(0);
        await expect(main).not.toHaveAttribute('inert', '');
        await expect(divider).toHaveAttribute('aria-valuenow', (await divider.getAttribute('aria-valuemax'))!);
        await expect(main.getByRole('textbox', { name: 'Message' })).toBeFocused();
        await expect(composers).toHaveCount(1);
      });

      // The whole-branch review: at its minimum size the card's body scrolls (a person's wheel, not a programmatic scroll,
      // which would also move the clipping frame), so every control of the request and the composer can be brought into the
      // card's visible rect; the header stays in place. UX wave U1b: the request is the card at the end of the card's
      // transcript, whose box keeps 200 px while a request waits in it (`[data-request-waiting]`, SessionPane.tsx). The
      // controls are reached by the body's scroll in two positions, not at once: the composer at its foot, the request's
      // buttons at its top.
      await test.step('at its minimum size the card’s body scrolls to its request’s controls at the transcript’s end and the composer', async () => {
        const body = card.locator('[data-pane="card"]');
        const request = card.getByRole('group', { name: 'Approval needed' });

        await (await sidebarRow(page, SIDEBAR_DRAG)).click(); // its permission is pending in nine-sessions.json
        await openSurface(page, 'Files'); // UX2: floating must have a real surface behind the card.
        await menu(app, 'panel.float');
        await expect(request.getByTestId('request-input')).toHaveText('git log --oneline');
        await dragBy(page, card.locator('[data-card-resize="top-left"]'), 2000, 2000);
        const frame = (await card.boundingBox())!;
        expect([Math.round(frame.width), Math.round(frame.height)], 'the card at its minimum').toEqual([360, 240]);

        const transcriptHeight = () => card.locator('[data-transcript-scroller]').evaluate((element) => element.getBoundingClientRect().height);
        await expect.poll(transcriptHeight, { message: 'the transcript keeps its floor beside the composer' }).toBeGreaterThanOrEqual(199);
        const box = (await body.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, 2000);
        // Each control's centre is inside the body's rect and is what a click there would reach.
        const reachable = (selector: string) =>
          card.evaluate((cardElement, selector) => {
            const view = cardElement.querySelector('[data-pane="card"]')!.getBoundingClientRect();
            return Array.from(cardElement.querySelectorAll<HTMLElement>(selector))
              .filter((element) => element.getClientRects().length > 0)
              .map((element) => {
                const r = element.getBoundingClientRect();
                const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
                const inside = x > view.left && x < view.right && y > view.top && y < view.bottom;
                return `${element.getAttribute('aria-label') ?? element.textContent?.trim()}: ${inside && element.contains(document.elementFromPoint(x, y))}`;
              });
          }, selector);
        await expect(card.locator('[data-request-end]').getByRole('group', { name: 'Approval needed' }), 'at the transcript’s end').toHaveCount(1);
        const composerBottom = async () => {
          const composer = (await card.locator('section[data-composer]').boundingBox())!;
          return composer.y + composer.height;
        };
        await expect.poll(composerBottom, { message: 'the composer’s bottom inside the card' }).toBeLessThanOrEqual(box.y + box.height + 1);
        expect(await body.evaluate((element) => element.scrollHeight > element.clientHeight), 'the body scrolls').toBe(true);
        // Back to the body's top with the wheel over the composer's toolbar, which is no scroller of its own.
        const toolbar = (await card.getByRole('toolbar', { name: 'Composer tools' }).boundingBox())!;
        await page.mouse.move(toolbar.x + toolbar.width / 2, toolbar.y + toolbar.height / 2);
        await page.mouse.wheel(0, -2000);
        await expect.poll(() => reachable('[data-request-card] button')).not.toContainEqual(expect.stringMatching(/: false$/));
        expect(await reachable('[data-request-card] button'), 'the request has buttons').not.toEqual([]);
        expect(await card.evaluate((element) => element.scrollTop), 'the card itself never scrolls').toBe(0);
        await expect(card.getByRole('heading', { name: SIDEBAR_DRAG })).toBeInViewport();
      });
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    }, { filesFor: USAGE });
  });
});

// ---- P4-B3: the main split's float (docs/doperpowers/plans/2026-10-20-p4-b3-layout.md, M6; the P4 composite's §2 item 5) -

// A session read from the engine's store (index mode, a scratch config home: maws-tools' scene), its transcript forty
// exchanges long, several screens in a pane, so the round trip's scroll rule has a place to keep.
const FLOAT_TITLE = 'P4-B3 float: a chat beside a wide tab';
async function withLongSession(body: (s: Scene, id: AppSessionId) => Promise<void>): Promise<void> {
  const scratch = scratchProject({ titles: [FLOAT_TITLE], label: 'p4b3-float' });
  try {
    const engineId = scratch.engineIds[0]!;
    const t = transcript({ sessionId: engineId, cwd: scratch.repo, start: Date.UTC(2026, 9, 20, 9, 0, 0) });
    const uuid = (k: number, n: number) => `b3f10000-0000-4000-8000-${String(k * 10 + n).padStart(12, '0')}`;
    t.user(uuid(0, 0), FLOAT_TITLE);
    for (let k = 1; k <= 40; k++) {
      t.text(uuid(k, 1), `Answer ${k}. ${'A paragraph long enough to wrap over a few lines in the narrower card. '.repeat(3)}`);
      t.turnEnd(uuid(k, 2));
      t.user(uuid(k, 3), `Question ${k + 1}`);
    }
    t.text(uuid(41, 1), 'The last answer.');
    t.turnEnd(uuid(41, 2));
    seedTranscript(scratch.config, scratch.repo, engineId, t.records);
    const s = await launchScene(scratch);
    try {
      await s.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())!.setContentSize(1440, 860));
      await s.page.waitForFunction(() => window.innerWidth === 1440 && window.innerHeight === 860);
      await body(s, s.ids[0]!);
    } catch (error) {
      await s.maws.cleanup();
      throw error;
    }
    await closeScene(s);
  } finally {
    rmSync(scratch.root, { recursive: true, force: true });
  }
}

// The id of the first transcript row in view at the scroller's top, and whether the scroller rests at its end.
const firstRowInView = (scroller: Locator) =>
  scroller.evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const rows = Array.from(el.querySelectorAll<HTMLElement>('[data-row-id]'))
      .map((row) => ({ id: row.dataset.rowId!, box: row.getBoundingClientRect() }))
      .filter((row) => row.box.bottom > top + 1)
      .sort((a, b) => a.box.top - b.box.top);
    return rows[0]?.id ?? null;
  });
const atEnd = (scroller: Locator) => scroller.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 2);

// The most composers of `id` (the session's address) the page held at once since this call, sampled after every DOM change.
async function watchComposers(page: Page, id: string): Promise<() => Promise<number>> {
  await page.evaluate((id) => {
    const w = window as unknown as { __b3Composers: number };
    const count = () => (w.__b3Composers = Math.max(w.__b3Composers, document.querySelectorAll(`section[data-composer="${id}"]`).length));
    w.__b3Composers = 0;
    count();
    new MutationObserver(count).observe(document.body, { childList: true, subtree: true });
  }, id);
  return () => page.evaluate(() => (window as unknown as { __b3Composers: number }).__b3Composers);
}

test.describe('the main split’s float (P4-B3)', () => {
  test('the divider holds a session at 320, arms past 160, disarms, floats on release; the card at the bottom right; the round trip', async () => {
    test.setTimeout(120_000);
    await withLongSession(async (s, id) => {
      const { page } = s;
      const address = await addressed(page, id); // the page's composers name the session's address
      const app = s.maws.app;
      const main = page.locator('[data-region="main"]');
      const area = page.locator('[data-main-area]');
      const divider = main.getByRole('separator', { name: 'Resize panes' });
      const card = main.getByRole('region', { name: 'Session card' });
      const outline = main.locator('[data-split-card-outline]'); // LC-3: the card's place while the drag is armed
      const composers = page.locator(`section[data-composer="${address}"]`);
      const left = page.locator('[data-pane="0"]');
      const right = page.locator('[data-pane="1"]');
      // the left column's width, as the main area's grid lays it out (a collapsed pane's body keeps its width, hidden)
      const leftWidth = () => area.evaluate((el) => Math.round(parseFloat(getComputedStyle(el).gridTemplateColumns.split(' ')[0]!)));
      const valueNow = async () => Number(await divider.getAttribute('aria-valuenow'));

      // The session in the left pane; Diagnostics (a tab of no session, so it only ever clamps) moved into the right one
      await show(s, id);
      await menu(app, 'diagnostics.open');
      await menu(app, 'pane.split');
      await expect(mainTabs(page).getByRole('tablist', { name: 'Right pane tabs' }).getByRole('tab', { name: /^Diagnostics/ })).toBeVisible();
      await expect(left.locator(`section[data-composer="${address}"]`)).toBeVisible();
      const paneScroller = left.locator('[data-transcript-scroller]');
      await expect(paneScroller.locator('[data-row-id]').first()).toBeVisible();

      // The draft, and a reader several screens up, in the pane
      const DRAFT = 'kept across the round trip';
      await left.getByRole('textbox', { name: 'Message' }).click();
      await page.keyboard.type(DRAFT);
      const scrollerBox = (await paneScroller.boundingBox())!;
      await page.mouse.move(scrollerBox.x + scrollerBox.width / 2, scrollerBox.y + scrollerBox.height / 2);
      await page.mouse.wheel(0, -2500);
      await expect(left.getByRole('button', { name: 'Jump to latest' })).toBeVisible();
      await expect.poll(() => atEnd(paneScroller)).toBe(false);
      const maxComposers = await watchComposers(page, address);

      const region = (await area.boundingBox())!;
      const r0 = await valueNow();
      expect(region.width, 'the main area is wide enough for both floors and a drag to 400').toBeGreaterThanOrEqual(720);

      // The reader's row as the pane is held at its floor is the place a float carries: the narrowing from r0 re-wraps
      // the rows, and the transcript's own anchoring may move the row at the top by one as it does (any resize, before P4).
      let heldRow: string | null = null;
      await test.step('the drag: 400 follows the pointer, 200 holds at 320, 159 arms, 161 disarms at 320 as it was, release at 150 floats', async () => {
        const box = (await divider.boundingBox())!;
        const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        // the pointer where the left pane's pointer-implied width is `implied` px (its width at pointer-down plus the travel)
        const to = (implied: number) => page.mouse.move(from.x + implied - r0, from.y, { steps: 4 });
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await to(400);
        await expect.poll(valueNow).toBe(400);
        expect(await leftWidth()).toBe(400);
        await to(200);
        await expect.poll(valueNow, 'held at S_MIN_PX').toBe(320);
        expect(await leftWidth()).toBe(320);
        await expect.poll(() => paneScroller.evaluate((el) => el.clientWidth)).toBeLessThanOrEqual(320);
        heldRow = await firstRowInView(paneScroller);
        expect(heldRow, 'a row in view').not.toBeNull();
        await to(159);
        await expect.poll(leftWidth, 'armed: the session’s column collapsed live').toBe(0);
        expect(Math.round((await right.locator(':scope > [role="tabpanel"]').boundingBox())!.width), 'the other pane spans the area').toBeGreaterThanOrEqual(Math.round(region.width) - 1);
        await expect(composers, 'S stays mounted while armed').toHaveCount(1);
        await expect(card, 'no card before release').toHaveCount(0);
        await expect(outline, 'LC-3: the card’s outline while armed').toBeVisible();
        await to(161);
        await expect.poll(leftWidth, 'disarmed: back at the floor').toBe(320);
        await expect(outline, 'a disarm takes the outline away').toHaveCount(0);
        expect(await firstRowInView(paneScroller), 'a disarm is lossless: the same row at the top').toBe(heldRow);
        await to(150);
        await expect.poll(leftWidth).toBe(0);
        const outlined = (await outline.boundingBox())!;
        await page.mouse.up();
        await expect(card).toBeVisible();
        await expect(outline).toHaveCount(0);
        const opened = (await card.boundingBox())!;
        for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(opened[key] - outlined[key]), `the card opens on its outline (${key})`).toBeLessThanOrEqual(1);
        await expect(divider, 'no divider while floating').toHaveCount(0);
      });

      const cardScroller = card.locator('[data-transcript-scroller]');
      await test.step('the card: at the main area’s bottom right, the session’s one composer with the keyboard, the draft and the reader’s row', async () => {
        expect(await cornerIn(card, area)).toEqual({ right: 16, bottom: 16 });
        await expect(card.getByRole('textbox', { name: 'Message' })).toBeFocused();
        await expect(card.getByRole('textbox', { name: 'Message' })).toHaveText(DRAFT);
        await expect(composers).toHaveCount(1);
        await expect.poll(() => firstRowInView(cardScroller), 'the same row at the top').toBe(heldRow);
        await expect(card.getByRole('button', { name: 'Jump to latest' })).toBeVisible();
      });

      await test.step('Dock: the split at r0 to the pixel; the text typed in the card and the card’s row in the pane', async () => {
        await page.keyboard.type(' and in the card');
        const box = (await cardScroller.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, -600);
        let cardRow: string | null = null;
        await expect.poll(async () => (cardRow = await firstRowInView(cardScroller))).not.toBe(heldRow);
        await card.getByRole('button', { name: 'Dock session' }).click();
        await expect(card).toHaveCount(0);
        await expect.poll(valueNow, 'the ratio at pointer-down').toBe(r0);
        expect(await leftWidth()).toBe(r0);
        await expect(left.getByRole('textbox', { name: 'Message' })).toBeFocused();
        await expect(left.getByRole('textbox', { name: 'Message' })).toHaveText(`${DRAFT} and in the card`);
        await expect.poll(() => firstRowInView(paneScroller), 'the card’s row').toBe(cardRow);
        await expect(composers).toHaveCount(1);
      });

      await test.step('a reader at the end floats and stays at the end', async () => {
        await left.getByRole('button', { name: 'Jump to latest' }).click();
        await expect.poll(() => atEnd(paneScroller)).toBe(true);
        const box = (await divider.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(region.x + 100, box.y + box.height / 2, { steps: 6 });
        await page.mouse.up();
        await expect(card).toBeVisible();
        await expect.poll(() => atEnd(cardScroller)).toBe(true);
        await expect(card.getByRole('button', { name: 'Jump to latest' })).toHaveCount(0);
      });

      expect(await maxComposers(), 'never two composers of the session at once').toBe(1);
    });
  });
});

// ---- UX wave U10b (O-43; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md, M7 and A6): the chat over an
// artifact is the card, the bar (the composer's box alone, with Open conversation and Hide chat) or hidden ("Show chat"
// in the header of what it floated over) -------------------------------------------------------------------------------

type Invoked<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };
async function invokeOk<T>(page: Page, name: string, input?: unknown): Promise<T> {
  const result = (await page.evaluate(([n, i]) => (window as unknown as { maws: { invoke(name: string, input: unknown): Promise<unknown> } }).maws.invoke(n as string, i), [name, input] as const)) as Invoked<T>;
  if (!result.ok) throw new Error(`${name} failed: ${result.error.code} ${result.error.message}`);
  return result.value;
}

// An invented document of `lines` paragraphs, opened from the library in a main tab and typed there; its tab's body.
const PROGRAMME_LINE = (k: number) => `Programme note ${k}: the choir sings this piece after the interval.`;
async function programmeInMain(page: Page, lines: number): Promise<{ id: string; body: Locator }> {
  await expect.poll(async () => (await invokeOk<{ state: string }>(page, 'engine.hostState')).state, { timeout: 20_000, message: 'the engine host is ready' }).toBe('ready');
  const { artifact } = await invokeOk<{ artifact: { id: string } }>(page, 'artifacts.create', { kind: 'document', title: 'Spring programme' });
  await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
  await page.locator('[data-library]').getByRole('article', { name: 'Spring programme', exact: true }).click({ timeout: 15_000 });
  const body = page.locator(`[data-region="main"] [data-artifact-tab="${artifact.id}"]`);
  const editor = body.locator('.ds-doc .ProseMirror').first();
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  for (let k = 1; k <= lines; k++) {
    await page.keyboard.insertText(PROGRAMME_LINE(k));
    if (k < lines) await page.keyboard.press('Enter');
  }
  await expect(editor.locator(':scope > p').filter({ hasText: PROGRAMME_LINE(lines) })).toHaveCount(1);
  return { id: artifact.id, body };
}

test.describe('the chat over an artifact (UX wave U10b, O-43)', () => {
  test('the split’s float over a document: Expand leaves the bar, its parts and width; the document scrolls clear of it; Hide chat, Show chat and where the keyboard is; Open conversation; ⇧⌘\\ from the document', async ({ maws }) => {
    test.setTimeout(120_000);
    const { page, app } = maws;
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())!.setContentSize(1440, 860));
    await page.waitForFunction(() => window.innerWidth === 1440 && window.innerHeight === 860);
    const main = page.locator('[data-region="main"]');
    const area = main.locator('[data-main-area]');
    await (await sidebarRow(page, 'Harness A')).click();
    const { body } = await programmeInMain(page, 40);
    await menu(app, 'pane.split'); // the document into a right pane
    const rightTab = mainTabs(page).getByRole('tablist', { name: 'Right pane tabs' }).getByRole('tab', { name: /^Spring programme/ });
    await expect(rightTab).toBeVisible();
    await mainTabs(page).getByRole('tablist', { name: 'Left pane tabs' }).getByRole('tab', { name: /^Harness A/ }).click();
    await rightTab.click(); // the document's pane takes the focus before Expand is pressed
    const header = body.locator('xpath=ancestor::*[@role="tabpanel"][1]');
    const card = main.getByRole('region', { name: 'Session card' });
    const bar = main.getByRole('region', { name: 'Chat' });
    const openConversation = bar.getByRole('button', { name: 'Open conversation' });
    const hideChat = bar.getByRole('button', { name: 'Hide chat' });
    const showChat = header.getByRole('button', { name: 'Show chat' });

    await test.step('Expand leaves the bar: the box alone at the lower right, 484 px with its two buttons, the keyboard in it', async () => {
      await header.getByRole('button', { name: 'Expand pane' }).click();
      await expect(bar).toBeVisible();
      await expect(card).toHaveCount(0);
      await expect(bar).toHaveAttribute('data-chat-presentation', 'bar');
      await expect(bar.getByRole('toolbar'), 'no toolbar row under the box').toHaveCount(0);
      await expect(bar.getByRole('button', { name: 'Show session card' }), 'no title button').toHaveCount(0);
      await expect(openConversation).toHaveAccessibleDescription('Harness A');
      await expect(hideChat).toBeVisible();
      await expect(bar.getByRole('textbox', { name: 'Message' })).toBeFocused();
      expect(Math.round((await bar.boundingBox())!.width)).toBe(484);
      expect(Math.round((await bar.locator('[data-composer-box]').boundingBox())!.width)).toBe(420);
      expect(await cornerIn(bar, area)).toEqual({ right: 16, bottom: 16 });
      await expect(showChat, 'no Show chat while the bar shows').toHaveCount(0);
    });

    await test.step('the document scrolls until its last line stands above the bar', async () => {
      await body.locator('.ds-doc').first().evaluate((scroller) => scroller.scrollTo({ top: scroller.scrollHeight }));
      const last = body.locator('.ds-doc .ProseMirror > p').filter({ hasText: PROGRAMME_LINE(40) });
      await expect.poll(async () => Math.round((await last.boundingBox())!.y + (await last.boundingBox())!.height) <= Math.round((await bar.locator('[data-composer-box]').boundingBox())!.y)).toBe(true);
    });

    await test.step('Hide chat: nothing floats, Show chat stands before Restore split with the keyboard; Show chat brings the bar back with the keyboard in it', async () => {
      await hideChat.click();
      await expect(bar).toHaveCount(0);
      await expect(card).toHaveCount(0);
      await expect(showChat).toBeFocused();
      expect(await nextControl(showChat)).toBe('Restore split');
      await showChat.click();
      await expect(bar).toBeVisible();
      await expect(showChat).toHaveCount(0);
      await expect(bar.getByRole('textbox', { name: 'Message' })).toBeFocused();
    });

    await test.step('Open conversation brings the card with the keyboard in its composer; its Close leaves the bar with the keyboard on Open conversation', async () => {
      await openConversation.click();
      await expect(card).toBeVisible();
      await expect(card.getByRole('textbox', { name: 'Message' })).toBeFocused();
      await expect(showChat, 'no Show chat while the card shows').toHaveCount(0);
      await card.getByRole('button', { name: 'Close session card' }).click();
      await expect(bar).toBeVisible();
      await expect(openConversation).toBeFocused();
    });

    await test.step('⇧⌘\\ from the document opens the bar, then a hidden chat, as the card with the keyboard in its composer', async () => {
      await menu(app, 'pane.focusOther');
      await expect(card).toBeVisible();
      await expect(card.getByRole('textbox', { name: 'Message' })).toBeFocused();
      await card.getByRole('button', { name: 'Close session card' }).click();
      await hideChat.click();
      await expect(showChat).toBeFocused();
      await menu(app, 'pane.focusOther');
      await expect(card).toBeVisible();
      await expect(card.getByRole('textbox', { name: 'Message' })).toBeFocused();
    });

    await test.step('Restore split ends the float', async () => {
      await header.getByRole('button', { name: 'Restore split', pressed: true }).click();
      await expect(card).toHaveCount(0);
      await expect(bar).toHaveCount(0);
      await expect(showChat).toHaveCount(0);
    });
    expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
  });
});

// ---- P3-G: the panel header and the editor host contract (the P3-G execution document, M3; acceptance 9 and 10) ---------

// A tab's menu opened from the keyboard (Shift+F10 on the tab) and its one move chosen by keys alone.
async function moveSideTabByKeys(page: Page, name: string, to: 'below' | 'above'): Promise<void> {
  await sideTab(sideColumn(page), name).focus();
  await page.keyboard.press('Shift+F10');
  const item = page.getByRole('menuitem', { name: to === 'below' ? 'Move below' : 'Move above', exact: true });
  await expect(item).toBeVisible();
  await expect(page.getByRole('menuitem', { name: to === 'below' ? 'Move above' : 'Move below', exact: true }), 'a tab moves only to the other group').toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Move to main space', exact: true }), 'the menu opened by keys focuses its first item').toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(item).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toHaveCount(0);
}

test.describe('the panel header and X32 (P3-G)', () => {
  test.use({ mawsEnv: HARNESS_ENV });

  test('the header shows a tool’s title, and an editor’s registration with its handlers, updates, disposal and closeGuard', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    const header = surface(panel.page, 'harness-editor').locator('[data-editor-header]');
    const title = header.locator('[data-header-title]');
    // UX wave U8b (M2, decision 4): the strip names the tab, the tool's own header row is drawn only for a tab that
    // registers one (X32), and the region's controls sit at the right end of the column's first strip.
    const upper = sideGroup(panel.page, 'upper');
    const strip = upper.locator('[data-side-strip]');
    const REGION_CONTROLS = ['Float conversation over surface', 'Expand surface', 'Hide side column'];
    const invoked = () => panel.page.evaluate(() => (window as unknown as PanelWindow).__maws_harness!.panel!.editor.invoked());
    const setEditor = (patch: Parameters<PanelHarnessApi['editor']['set']>[0]) =>
      panel.page.evaluate((patch) => (window as unknown as PanelWindow).__maws_harness!.panel!.editor.set(patch), patch);
    await test.step('resting cards reserve no header; an opened plain tool is named by its tab, the region’s controls at the strip’s end', async () => {
      await expect(sessionCards(panel.page)).toBeVisible();
      await expect(panel.region.locator('[data-editor-header]')).toHaveCount(0);
      await panel.call('addTool', 'harness-stub');
      await expect(sideTab(upper, 'Stub')).toHaveAttribute('aria-selected', 'true');
      await expect(surface(panel.page, 'harness-stub').locator('[data-editor-header]'), 'a tool that registers nothing has no header row').toHaveCount(0);
      for (const name of REGION_CONTROLS) await expect(strip.getByRole('button', { name, exact: true })).toBeVisible();
      await expect(panel.region.getByRole('button', { name: 'Close surface', exact: true }), 'Hide side column replaced it').toHaveCount(0);
    });

    // The editor comes into view in place of Stub, which stays a tab of the strip.
    const editor = await panel.call('addTool', 'harness-editor');
    await expect(surface(panel.page, 'harness-stub')).toHaveCount(0);
    await test.step('acceptance 9: the registration’s breadcrumb, saved state, count, actions and Export, each invoking its handler', async () => {
      await panel.call('maximize', true); // room for the whole left side
      await expect(title).toHaveText('Q3 brief');
      await expect(header.locator('[data-header-breadcrumb]')).toHaveText('Docs/Planning/');
      await expect(header.locator('[data-header-breadcrumb]')).toBeVisible();
      // the word cut (P23): a save in flight is the header's ring, named Saving…
      await expect(header.getByRole('progressbar', { name: 'Saving…' })).toBeVisible();
      await header.getByRole('button', { name: '3 open comments' }).click();
      await header.getByRole('button', { name: 'Version history' }).click();
      await header.getByRole('button', { name: 'Open in tab' }).click();
      await header.getByRole('button', { name: 'Export' }).click();
      await expect(panel.page.getByRole('menuitem')).toHaveText(['PDF', 'Word document']);
      await panel.page.getByRole('menuitem', { name: 'PDF' }).click();
      expect(await invoked()).toEqual(['comments', 'history', 'open-in-tab', 'export:pdf']);
    });

    await test.step('acceptance 9: an update to saved shows "All changes saved"; disposal leaves the tab’s plain title', async () => {
      await setEditor({ saved: 'saved' });
      await expect(header.getByText('All changes saved')).toBeVisible();
      await setEditor({ registered: false });
      // UX wave U8b (M2): with no registration the tool has no header row; the strip's tab names it.
      await expect(header).toHaveCount(0);
      await expect(sideTab(upper, 'Editor')).toHaveAttribute('aria-selected', 'true');
      await expect(panel.region.getByRole('button', { name: 'Export' })).toHaveCount(0);
      await setEditor({ registered: true });
      await expect(title).toHaveText('Q3 brief');
    });

    await test.step('the header at the panel’s narrowest: three actions and Export fold into "More actions", the title keeps its room', async () => {
      await setEditor({ unresolved: 0 }); // the comments action is an ordinary action again: three actions plus Export
      await panel.call('setWidth', 280); // restored from maximized too
      for (const name of REGION_CONTROLS) await expect(strip.getByRole('button', { name, exact: true })).toBeInViewport();
      await expect(title).toBeVisible();
      expect(await title.evaluate((el) => el.scrollWidth - el.clientWidth), 'the title is whole, not truncated').toBeLessThanOrEqual(0);
      for (const name of ['Version history', 'Open in tab', 'Comments', 'Export']) await expect(header.getByRole('button', { name })).toHaveCount(0);
      const overflow = await header.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow, 'nothing spills past the header').toBeLessThanOrEqual(0);
      await header.getByRole('button', { name: 'More actions' }).click();
      await expect(panel.page.getByRole('menuitem')).toHaveText(['Version history', 'Open in tab', 'Comments', 'PDF', 'Word document']);
      await panel.page.getByRole('menuitem', { name: 'Word document' }).click();
      expect((await invoked()).at(-1)).toBe('export:docx');
      await panel.call('setWidth', 380); // UX wave U8b (M1): 380 px drawn (no longer the automatic width), a header over 360
      await expect(header.getByRole('button', { name: 'Export' })).toBeVisible();
      await setEditor({ unresolved: 3 });
    });

    await test.step('acceptance 9: a closeGuard answering false keeps the tab open', async () => {
      await setEditor({ allowClose: false });
      // UX2 singletons have no fake tab strip: close the retained ref through the host's actual guarded close API.
      expect(await panel.call('closeTab', editor), 'the guard vetoes').toBe(false);
      expect(await panel.ids()).toContain(editor);
      await expect(title).toHaveText('Q3 brief');
      // Switched away, the editor's body unmounts; its registration stays with the tab, and its guard still vetoes. UX
      // wave U8b (M2): Stub comes into view in place of the editor, whose tab stays in the strip.
      await openSurface(panel.page, 'Stub');
      await expect(sideTab(upper, 'Stub')).toHaveAttribute('aria-selected', 'true');
      await expect(sideTab(upper, 'Editor')).toHaveAttribute('aria-selected', 'false');
      await expect(surface(panel.page, 'harness-editor')).toHaveCount(0);
      expect(await panel.call('closeTab', editor), 'the inactive ref’s guard vetoes').toBe(false);
      expect(await panel.ids()).toContain(editor);
      await panel.call('selectTab', editor);
      await setEditor({ allowClose: true });
      expect(await panel.call('closeTab', editor), 'the confirmed close releases the editor').toBe(true);
      await expect.poll(() => panel.ids()).not.toContain(editor);
      await expect(sideTab(upper, 'Stub'), 'its neighbour comes into view').toHaveAttribute('aria-selected', 'true');
      await expect(sideTab(upper, 'Editor')).toHaveCount(0);
    });
    panel.expectQuietConsole();

    // UX wave U8b (M3), addendum 7 of the branch review's fix wave: a frame of another origin (the Artifacts viewer's
    // delivered page) took the pointer's events from the bar as soon as a drag reached it, so the bar never moved toward it.
    // A frame of the artifact scheme fills one group's body, then the other's, and the bar is dragged into it each time.
    await test.step('the bar between the groups drags over a frame of another origin in either group, and the release ends the drag', async () => {
      const { page } = maws;
      await panel.call('addTool', 'session-info'); // beside Stub, the one tab left
      await moveSideTabByKeys(page, 'Stub', 'below');
      await expect(sideGroup(page, 'lower')).toHaveAttribute('aria-label', 'Stub');
      const bar = sideColumn(page).getByRole('separator', { name: 'Resize groups', exact: true });
      const frameIn = (group: 'upper' | 'lower') =>
        sideGroup(page, group).locator('[role="tabpanel"]').evaluate((body) => {
          document.querySelector('[data-scene-frame]')?.remove();
          body.style.position = 'relative';
          const frame = document.createElement('iframe');
          frame.setAttribute('sandbox', 'allow-scripts');
          frame.setAttribute('data-scene-frame', '');
          frame.src = 'maws-artifact://scene-frame/index.html';
          frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0';
          // loaded, so its document stands in its own process and hit-testing reaches it, as a delivered page's does
          return new Promise<void>((resolve) => {
            frame.addEventListener('load', () => resolve(), { once: true });
            body.append(frame);
          });
        });
      for (const [group, dy] of [['upper', -48], ['lower', 48]] as const) {
        await frameIn(group);
        const box = (await bar.boundingBox())!;
        const x = Math.round(box.x + box.width / 2);
        const y = Math.round(box.y + box.height / 2);
        const before = Number(await bar.getAttribute('aria-valuenow'));
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + dy, { steps: 4 });
        await page.mouse.up();
        await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow')), { message: `dragged into the frame in the ${group} group` })[dy < 0 ? 'toBeGreaterThan' : 'toBeLessThan'](before);
        const released = await bar.getAttribute('aria-valuenow');
        await page.mouse.move(x, y - dy, { steps: 4 }); // no button: the drag is over
        await expect(bar, 'the release ended the drag').toHaveAttribute('aria-valuenow', released!);
        expect(await page.evaluate(() => document.documentElement.hasAttribute('data-resizing')), 'no drag left marked').toBe(false);
      }
    });
  });
});

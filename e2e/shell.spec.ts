// The built shell on the stub scenario `nine-sessions.json` with a manual clock, so every timed transition happens when the
// test says (`advanceTo`), never in a race with the wall clock: one scene from a request to a relaunch, and one of what
// covers a session (Settings, a page, the slash palette). Menu-sink actions are clicked by menu item id in main
// (Playwright's keyboard never reaches a macOS menu accelerator); renderer-sink chords go through `page.keyboard`; events
// are captured through `window.maws.on`; themes are checked by computed token colours; the quit guard by its stderr line,
// whose count is the one the driven engine state implies. Never `setViewportSize`: the window's own bounds are what the
// test drives. What each part does by itself is the unit tests' (src/renderer/src/app, stores, sidebar, destination).
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import type { EventPayload } from '../src/shared/ipc/schema';
import { invoke, value } from './support/c7-replay';
import { launchMaws, type MawsLaunch } from './support/launch';
import { slashPaletteMovesNothing } from './support/palette-geometry';
import { END_ROW } from './support/request-keys'; // UX wave U1b
import { drag } from './support/drag';
import { closeProject, listHeading, openProject, projectRow, sidebarRow } from './support/sidebar';
import { backToTabs, openAppDestination, openSettings, pageRegion } from './support/shell';

const SHELL_ENV = {
  MAWS_HARNESS: '0',
  MAWS_SESSION_SOURCE: 'stub:test/fixtures/shell/nine-sessions.json',
  MAWS_SCENARIO_CLOCK: 'manual',
  MAWS_E2E_QUIT_ANSWER: 'quit',
};

// The scenario's sessions (test/fixtures/shell/nine-sessions.json).
// The row of the shown session's tabs (session tabs, 2026-12-22); a split names its two "Left pane tabs" and "Right pane tabs".
const MAIN_TABS = 'Main space tabs';
const CHARTER = 'app-9a1d4262';
const FIX = 'Fix sidebar drag';
// Its read-only request comes at 3000 on the manual clock
const CHARTER_TITLE = 'Charter + research';
const SIP = 'Sidebar interaction pass';
const QUOTA = 'Quota reset recovery';
const NORTH = 'Workstation north star';
const USAGE_PROJECT = 'claude-usage-menubar';

type Notified = EventPayload<'attention.notified'>;
declare global {
  interface Window {
    __maws_e2e?: Notified[];
  }
}

test('shell: what needs the person, a request announced and allowed from its hover card, the split, the palette, themes, the quit guard, and a relaunch', async () => {
  test.setTimeout(180_000);
  const first = await launchMaws({ env: SHELL_ENV });
  try {
    const stderr = collectStderr(first.app);
    const saved = await firstInstance(first);
    // P5 O3-D (Q1): on the daemon shape the sessions outlive the app, so the quit asks nothing and says what it left
    const daemon = value(await invoke(first.page, 'host.status', undefined)).transport === 'daemon';
    await first.app.close();
    expect(quitLines(stderr()), 'the quit guard counts four mid-turn after the 8 s entry').toEqual([`quit-guard: 4 mid-turn, ${daemon ? 'not asked: they outlive the app' : 'auto-answered quit'}`]);

    const second = await launchMaws({ env: SHELL_ENV, userData: first.userData });
    try {
      await relaunchedInstance(second, saved);
    } finally {
      await second.cleanup();
    }
  } finally {
    await first.cleanup(); // removes the profile both launches used
  }
});

// UX wave U7b, O-40 (docs/doperpowers/plans/2026-11-12-ux-wave-U7-sidebar-title-bar-destinations.md, M8; A7 and §H):
// Settings is a dialog over the window and Customize a page beside the sidebar. Esc or ⌘W on the dialog closes it alone,
// and the composer has the keyboard and the draft again; Back from the page returns to the tab with its draft. Then E11
// F2b (plan 2.1): a started session's composer, docked at the pane's foot, in a window too short for the palette's 384 px
// cap above it: the palette opens above the editor, capped by the room there, and moves nothing
// (support/palette-geometry.ts; sessions.spec.ts runs the same over an unstarted New chat's centred composer).
test('Settings and a page over a session give back its draft and the keyboard; the slash palette over its docked composer moves nothing', async () => {
  const DRAFT = 'A draft that waits behind Settings';
  const maws = await launchMaws({ env: SHELL_ENV });
  try {
    const { app, page } = maws;
    await expect(page.getByTestId('sidebar-tree')).toBeVisible({ timeout: 10_000 });
    await (await sidebarRow(page, CHARTER_TITLE)).click();
    await expect.poll(() => tabLabels(page, MAIN_TABS)).toEqual([CHARTER_TITLE]);
    const main = page.locator('[data-region="main"]');
    // read under the dialog too, where everything outside it is hidden from accessibility
    const composer = main.getByRole('textbox', { name: 'Message', includeHidden: true });
    await composer.click();
    await page.keyboard.type(DRAFT);
    await expect(composer).toHaveText(DRAFT);

    await test.step('Edit ▸ Select All with a sidebar button holding the keyboard takes the conversation, none of the app around it', async () => {
      await page.getByRole('navigation', { name: 'App destinations' }).getByRole('button', { name: 'Projects', exact: true }).focus();
      await menu(app, 'edit.selectAll');
      await expect.poll(() => page.evaluate(() => {
        const selection = getSelection()!;
        const conversation = document.querySelector('[data-region="main"] [data-transcript-scroller]')!;
        return selection.rangeCount > 0 && conversation.contains(selection.getRangeAt(0).commonAncestorContainer);
      }), { message: 'Select All keeps to the conversation' }).toBe(true);
      await page.evaluate(() => getSelection()!.removeAllRanges());
    });

    await test.step('Settings: Esc, then ⌘W, close the dialog alone', async () => {
      await composer.click();
      await expect(composer).toBeFocused();
      const dialog = await openSettings(app, page);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(composer).toBeFocused();
      await expect(composer).toHaveText(DRAFT);

      await openSettings(app, page);
      await menu(app, 'tab.close');
      await expect(dialog).toHaveCount(0);
      expect(await tabLabels(page, MAIN_TABS), '⌘W closed the dialog, not the tab').toEqual([CHARTER_TITLE]);
    });

    await test.step('a page, and Back', async () => {
      await openAppDestination(page, 'Customize');
      await expect(pageRegion(page)).toHaveAttribute('data-destination', 'customize');
      await backToTabs(page);
      await expect.poll(() => tabLabels(page, MAIN_TABS)).toEqual([CHARTER_TITLE]);
      await expect(composer).toBeVisible();
      await expect(composer).toHaveText(DRAFT);
    });

    await test.step('the slash palette in a short window', async () => {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 72, y: 48, width: 1200, height: 440 }));
      await (await sidebarRow(page, NORTH)).click();
      await expect.poll(() => tabLabels(page, MAIN_TABS)).toEqual([NORTH]);
      await expect(composer).toBeVisible();
      // The pointer leaves the row it clicked: resting there, it opens the row's hover card 300 ms later, which on a slow
      // runner stands over the composer when the palette's check clicks it, and never closes while the pointer stays. It
      // goes to the composer's far end: a card already open stands beside the sidebar, 342 px wide, and a pointer on the
      // card holds it open (at this window's 440 px a session's card reaches down over the composer's middle).
      const box = (await composer.boundingBox())!;
      await page.mouse.move(box.x + box.width - 8, box.y + box.height / 2);
      await expect(page.locator('[data-hover-card]')).toHaveCount(0);
      await slashPaletteMovesNothing(page, 'a started session');
    });
    expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
  } finally {
    await maws.cleanup();
  }
});

interface Saved {
  bounds: { x: number; y: number; width: number; height: number };
  left: string[];
  right: string[];
}

async function firstInstance(maws: MawsLaunch): Promise<Saved> {
  const { app, page } = maws;
  const sidebar = page.locator('[data-region="sidebar"]');
  const main = page.locator('[data-region="main"]');
  const badge = () => app.evaluate(({ app }) => app.dock?.getBadge());

  for (const name of ['sidebar', 'main']) await expect(page.locator(`[data-region="${name}"]`)).toBeVisible({ timeout: 10_000 });
  const tokens = await themeTokens(page); // once the stylesheet is in
  // The window's own bounds, so the relaunch has something specific to restore.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 72, y: 48, width: 1360, height: 860 }));

  await test.step('what needs the person, the longest wait first', async () => {
    await expect(listHeading(page, 'Needs attention')).toHaveAccessibleName('Needs attention, 3');
    await expect.poll(() => rowGlyphs(page.getByTestId('sidebar-tree'))).toEqual([[FIX, 'Needs approval'], [SIP, 'Question'], [QUOTA, 'Plan review']]);
  });

  await test.step('dark switches the whole shell, the Overview with it', async () => {
    const overview = main.getByRole('dialog', { name: 'Overview' });
    const overviewButton = page.getByRole('banner').getByRole('button', { name: /^Overview/ });
    await expect(overviewButton).toHaveAccessibleName('Overview, 3 waiting');
    await overviewButton.click();
    await expect(overview.getByRole('article', { name: FIX }).getByTestId('request-input')).toHaveText('git log --oneline');
    await menu(app, 'theme.dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect.poll(() => regionBackground(page)).toBe(tokens.dark['--rail']);
    await expect.poll(() => noLeftovers(page, tokens.light), { message: 'no light colour in the dark theme (regions, rows, cards)' }).toEqual([]);
    await menu(app, 'theme.light');
    await expect.poll(() => regionBackground(page)).toBe(tokens.light['--rail']);
    await overviewButton.click();
    await expect(overview).toHaveCount(0);
  });

  await test.step('a read-only request arrives while the window is unfocused', async () => {
    await page.evaluate(() => {
      const notified: Notified[] = [];
      window.__maws_e2e = notified;
      window.maws.on('attention.notified', (payload) => notified.push(payload));
    });
    const notified = () => page.evaluate(() => window.__maws_e2e!);
    await expect.poll(badge).toBe('3');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].blur());
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((win) => win.isFocused())), 'the blur took').toBe(false);
    await advanceTo(app, 3000);
    await expect.poll(async () => (await notified()).length, { timeout: 5_000, message: 'attention.notified within 5 s' }).toBe(1);
    const [notice] = await notified();
    expect(notice).toMatchObject({ appSessionId: CHARTER });
    // The unsigned packaged app cannot post; the dev build posts only where macOS lets Electron (not on the owner's Mac yet).
    if (maws.packaged) expect(notice.delivery, 'the unsigned build falls back').toBe('fallback');
    else expect(['os', 'fallback']).toContain(notice.delivery);
    if (notice.delivery === 'fallback') {
      // The toast's text, not the live region's announcement of it (F12 moved ToastHost out of the main region).
      await expect(page.getByText('Charter + research needs you · Read: docs/charter.md', { exact: true })).toBeVisible();
    }
    await expect.poll(badge).toBe('4');
  });

  await test.step('it is allowed from its hover card', async () => {
    const card = await hoverRow(page, CHARTER_TITLE);
    await expect(card.getByTestId('request-input')).toHaveText(/\/docs\/charter\.md$/);
    const allow = card.getByRole('button', { name: 'Allow once', exact: true });
    await allow.click();
    await expect(allow).toHaveCount(0);
    await closeProject(page, 'MAWS');
    await expect(projectRow(page, 'MAWS').getByLabel('2 waiting')).toBeVisible();
    await expect.poll(badge).toBe('3');
  });

  await test.step('⌘⇧J lands on the session that waited longest, the keyboard on its request', async () => {
    await advanceTo(app, 8000); // Usage reset countdown ends its turn, which the quit guard's count below tells
    await menu(app, 'attention.next');
    await expect.poll(() => tabLabels(page, MAIN_TABS)).toEqual([FIX]);
    const panel = main.getByRole('tabpanel');
    // The stub answers a session's history itself (empty and complete, stub-source.ts) through mawsd's relay, so the pane
    // hydrates to nothing; one the relay sent on to the engine host stays reading (or fails)
    await expect(panel.locator('.transcript[data-hydration="ready"]'), 'the stub answered the history read').toHaveCount(1);
    const request = panel.locator('[data-request-end]').getByRole('group', { name: 'Approval needed' });
    await expect(request.getByTestId('request-input')).toHaveText('git log --oneline');
    await expect(panel.getByRole('textbox', { name: 'Message' }), 'the composer beside the request').toBeVisible();
    await expect(panel.locator(END_ROW), 'the keyboard on the request’s row').toBeFocused();
  });

  await test.step('another session as a tab, and a tab dragged to the edge opens the split', async () => {
    await (await sidebarRow(page, NORTH)).click({ modifiers: ['Meta'] });
    await expect.poll(() => tabLabels(page, MAIN_TABS)).toEqual([FIX, NORTH]);
    await drag(page, page.getByRole('tab', { name: FIX, exact: true }), page.getByTestId('drop-edge'), page.getByTestId('drop-edge-highlight'));
    await expect.poll(() => tabLabels(page, 'Right pane tabs'), { message: 'the drop edge opens the split' }).toEqual([FIX]);
    expect(await tabLabels(page, 'Left pane tabs')).toEqual([NORTH]);
  });

  await test.step('⌘K: a title typed and ⏎ goes to the session, ⌃Tab back to the split', async () => {
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await page.getByRole('tab', { name: FIX, exact: true }).focus(); // off the sidebar's row, whose card a returned focus would open
    await menu(app, 'palette.open');
    // Radix moves focus into the dialog after it mounts, and a key sent before that is lost (P3-F, tracker row 264)
    await expect(palette.getByRole('combobox')).toBeFocused();
    await page.keyboard.type('north');
    await expect(palette.getByRole('group', { name: 'Sessions' }).getByRole('option')).toHaveText([new RegExp(NORTH)]);
    await page.keyboard.press('Enter');
    await expect(palette).toHaveCount(0);
    await expect.poll(() => tabLabels(page, MAIN_TABS), { message: 'its own space, with no split' }).toEqual([NORTH]);
    await page.keyboard.press('Control+Tab');
    await expect.poll(() => tabLabels(page, 'Right pane tabs'), { message: 'the split as it was left' }).toEqual([FIX]);
  });

  await test.step('the sidebar as the person leaves it', async () => {
    const resizer = sidebar.getByRole('separator', { name: 'Resize sidebar' });
    await dragBy(page, resizer, -40);
    await expect(resizer).toHaveAttribute('aria-valuenow', '200');
    await openProject(page, USAGE_PROJECT);
    const usageKey = (await projectRow(page, USAGE_PROJECT).getAttribute('data-tree-id'))!.slice('p:'.length);
    await expect.poll(() => layoutGet(page, 'sidebar.view'), { message: 'the view is written' }).toMatchObject({ version: 1, view: 'projects', project: usageKey });
    await expect
      .poll(async () => {
        const regions = (await layoutGet(page, 'regions')) as { sidebar: { width: number } };
        const tabs = (await layoutGet(page, 'main.tabs')) as { current: string; sets: Record<string, { panes: unknown[] }> };
        return [regions.sidebar.width, tabs.sets[tabs.current]?.panes.length];
      }, { message: 'the layout is written back' })
      .toEqual([200, 2]);
  });

  expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
  return {
    bounds: await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds()),
    left: await tabLabels(page, 'Left pane tabs'),
    right: await tabLabels(page, 'Right pane tabs'),
  };
}

async function relaunchedInstance(maws: MawsLaunch, saved: Saved): Promise<void> {
  const { app, page } = maws;
  // The sidebar opens at the view, the project and the width it was left at
  await expect(projectRow(page, USAGE_PROJECT)).toHaveAttribute('aria-expanded', 'true', { timeout: 10_000 });
  await expect(page.locator('[data-region="sidebar"]').getByRole('separator', { name: 'Resize sidebar' })).toHaveAttribute('aria-valuenow', '200');
  await expect.poll(() => tabLabels(page, 'Left pane tabs'), { message: 'the tabs and the split are back' }).toEqual(saved.left);
  expect(await tabLabels(page, 'Right pane tabs')).toEqual(saved.right);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds()), 'the window bounds are restored').toEqual(saved.bounds);
  expect(maws.consoleErrors(), 'the relaunched console stays free of errors').toEqual([]);
}

// ---- helpers ---------------------------------------------------------------------------------------------------------------

// Clicks an application-menu item in main, by the id `buildMenu` gives it.
async function menu(app: ElectronApplication, id: string): Promise<void> {
  const clicked = await app.evaluate(({ Menu }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (!item?.enabled) return false;
    item.click();
    return true;
  }, id);
  expect(clicked, `menu item ${id} exists and is enabled`).toBe(true);
}

// Plays the scenario's timeline up to `ms` (the manual clock, MAWS_SCENARIO_CLOCK=manual).
async function advanceTo(app: ElectronApplication, ms: number): Promise<void> {
  await app.evaluate((_electron, ms) => {
    const scenario = (globalThis as { __maws_scenario?: { advanceTo(ms: number): unknown } }).__maws_scenario;
    if (!scenario) throw new Error('no scenario clock: the app is not in launch mode scenario with MAWS_SCENARIO_CLOCK=manual');
    return scenario.advanceTo(ms); // M5b fix round 2: on the daemon shape a relay to mawsd, awaited (D11)
  }, ms);
}

function collectStderr(app: ElectronApplication): () => string {
  let text = '';
  app.process().stderr?.on('data', (chunk) => (text += String(chunk)));
  return () => text;
}

const quitLines = (stderr: string) => stderr.split('\n').filter((line) => line.startsWith('quit-guard:'));

const layoutGet = async (page: Page, key: 'regions' | 'main.tabs' | 'sidebar.view') => value(await invoke(page, 'layout.get', { key })).value;

// A tree's sessions in order, each with what its mark says.
const rowGlyphs = (tree: Locator) =>
  tree
    .locator('[data-kind="session"]')
    .evaluateAll((els) => els.map((el) => [el.getAttribute('aria-label'), el.querySelector('[role="img"]:not([aria-label="Worktree"]):not([aria-label="Pinned"])')?.getAttribute('aria-label')]));

// What a strip holds, as mounted: under a page the strip is invisible, and under the Settings dialog everything outside
// the dialog is hidden from accessibility, so the tablist is found with its hidden kin too (UX wave U7b).
const tabLabels = (page: Page, strip: string) =>
  page
    .getByRole('tablist', { name: strip, includeHidden: true })
    .locator('[role="tab"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));

// Hovers a session's row (its project expanded, W11) with the pointer and returns its open hover card. The hover is
// retried from a neutral point: now and then, right after a Radix menu has closed, Chromium keeps the synthetic pointer's
// hover state stale and the row sees no pointerenter although it is the hit target (a fresh move in fixes it).
async function hoverRow(page: Page, title: string): Promise<Locator> {
  const card = page.getByRole('dialog', { name: title });
  const row = await sidebarRow(page, title);
  await expect(async () => {
    await page.mouse.move(700, 400);
    await row.hover();
    await expect(card).toBeVisible({ timeout: 2_000 });
  }, `the hover card of ${title} opens`).toPass({ timeout: 10_000 });
  return card;
}

// A resizer drag along x by `dx` pixels.
async function dragBy(page: Page, resizer: Locator, dx: number): Promise<void> {
  const box = (await resizer.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 10 });
  await page.mouse.up();
}

// ---- themes ----------------------------------------------------------------------------------------------------------------

const COLOUR_TOKENS = [
  '--bg', '--rail', '--bg-raised', '--bg-overlay', '--bg-hover', '--bg-active', '--border', '--border-strong', '--fg', '--fg-muted', '--fg-faint',
  '--accent', '--accent-soft', '--success', '--warning', '--danger', '--info', '--diff-add-bg', '--diff-del-bg',
] as const;
type Palette = Record<(typeof COLOUR_TOKENS)[number], string>;

// Every colour token resolved to its computed colour under each theme, by probing inside a `[data-own-look]` element (tokens.css).
async function themeTokens(page: Page): Promise<{ light: Palette; dark: Palette }> {
  return page.evaluate((names) => {
    const resolve = (theme: string) => {
      const host = document.createElement('div');
      host.setAttribute('data-own-look', theme);
      const probe = document.createElement('span');
      host.append(probe);
      document.body.append(host);
      const out: Record<string, string> = {};
      for (const name of names) {
        probe.style.color = `var(${name})`;
        out[name] = getComputedStyle(probe).color;
      }
      host.remove();
      return out;
    };
    return { light: resolve('light'), dark: resolve('dark') } as { light: Palette; dark: Palette };
  }, COLOUR_TOKENS);
}

// Resolve the actual rail surface, not a descendant or the page behind it.
const regionBackground = (page: Page) => page.evaluate(() => getComputedStyle(document.querySelector('[data-region="sidebar"]')!).backgroundColor);

// Elements (portals included: menus, the hover card, the palette, toasts) whose background, text or border colour is a
// colour only the other theme's tokens produce: a remnant of it. Returns the first few offenders, described.
async function noLeftovers(page: Page, other: Palette): Promise<string[]> {
  const themed = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  const own = themed === 'dark' ? (await themeTokens(page)).dark : (await themeTokens(page)).light;
  const forbidden = [...new Set(Object.values(other))].filter((colour) => !Object.values(own).includes(colour));
  return page.evaluate((forbidden) => {
    const props = ['background-color', 'color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color'];
    const offenders: string[] = [];
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const style = getComputedStyle(el);
      for (const prop of props) {
        const value = style.getPropertyValue(prop);
        if (forbidden.includes(value)) {
          offenders.push(`${el.tagName.toLowerCase()}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : ''}.${el.className} ${prop} ${value}`);
          break;
        }
      }
      if (offenders.length >= 8) break;
    }
    return offenders;
  }, forbidden);
}

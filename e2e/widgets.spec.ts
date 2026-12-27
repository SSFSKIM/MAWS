// C11's widgets end to end (C11 execution document, Acceptance item 2), on the harness's `#widgets` page; the page needs
// a harness build (`pnpm e2e:widgets` builds one and runs this file; under a plain build the cases skip). Three groups.
// Interactive: C7's composer over a scenario session (C5's `nine-sessions`), every read answered in main by the
// fixture-backed widget backend (MAWS_WIDGET_BACKEND=fixtures) from the probe's recorded answers, whatever the order;
// the case types `/` in the composer and opens every widget. Replay conformance: C3's strict replay behind a launched session, the widgets
// mounted passively, and a scripted driver issuing exactly the fixture's recorded frames in order through
// `window.__maws_widgets.read` (the widgets' own query under their own keys) and `window.maws.invoke`; the replay ends
// on any unrecorded write, so its reaching the fixture's `meta exit` is the proof nothing else was written.
// The third group manages plugins, and opens a New chat, in the product's window over the plugin CLI stub.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import type { SessionEvent } from '@shared/graph/events';
import type { OperationEvent } from '@shared/engine/operations';
import type { WidgetsHarnessApi, WidgetsPane } from '../src/renderer/src/harness/widgets/api';
import type { WidgetBackend } from '../test/support/widget-backend';
import { scratchMarketplace, stubCalls, writePluginCliStub, type PluginCliStub, type StubState } from '../test/support/plugin-cli-stub';
import { invoke, launchReady, value } from './support/c7-replay';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { newChatIn, openProject, sidebarRow } from './support/sidebar';
import { pageRegion } from './support/shell';
import { customizePage } from './support/customize';
import { expectNewChatInFront } from './support/screen-reader-only';

// A packaged app is built without the harness (`pnpm build:app`), whatever `out/` holds now.
const HARNESS_BUILT = !process.env.MAWS_E2E_EXECUTABLE && existsSync(join(REPO_ROOT, 'out/renderer/harness.html'));

const SCENARIO = 'stub:test/fixtures/shell/nine-sessions.json';
const READY = 'app-7412a115'; // ready, idle, routed through the relay
const READS = 'spikes/protocol-probe/fixtures/reads.jsonl';
const NAMES = ['model', 'effort', 'fast', 'permissions', 'usage', 'config', 'plugins', 'mcp', 'sandbox', 'hooks', 'memory', 'skills', 'agents', 'status', 'compact', 'context', 'rename', 'resume', 'export', 'diff', 'rewind' /* W3 */, 'btw' /* E3 */, 'reload-plugins' /* E11 §2.2: the engine's terminal-only command as MAWS's action */];

// E8 (M3): `/plugins` reads the engine's CLI through the engine host, which runs MAWS_E2E_ENGINE_BIN; under the widget
// backend that is the plugin CLI stub (test/support/plugin-cli-stub.ts) over this starting state: one folder
// marketplace offering three plugins, one of them installed for the user. The CLI runs in the session's directory, which
// the scenario's record names on a machine long gone, so the cases that open `/plugins` point the session's status at a
// scratch project first (`inProject`).
const MARKET = 'e8-scratch';
const MARKET_PLUGINS = [
  { name: 'e8-probe', version: '0.1.0', description: 'One skill and one command, for the probe' },
  { name: 'e8-extra', version: '0.3.0', description: 'A second plugin of the scratch marketplace' },
  { name: 'e8-tools', version: '1.0.0', description: 'An installed plugin of the scratch marketplace' },
];
const stubStart = (market: string): StubState => ({
  marketplaces: [{ name: MARKET, source: 'directory', path: market, plugins: MARKET_PLUGINS }],
  installed: [{ id: `e8-tools@${MARKET}`, version: '1.0.0', scope: 'user', enabled: true, projectPath: null }],
  fail: {},
});

type BackendLaunch = MawsLaunch & { cli: PluginCliStub; project: string };

// The scenario with READY's project at the launch's scratch project, the copy beside it (its transcripts by absolute
// path): the product window's Customize shows a project's directory, which the scenario names on a machine long gone,
// and `/plugins`' Open Discover opens Customize for the project whose directory is the session's (Decision Log 10).
function scenarioHere(userData: string, project: string): string {
  const path = join(REPO_ROOT, SCENARIO.slice('stub:'.length));
  const scenario = JSON.parse(readFileSync(path, 'utf8')) as { projects: { id: string; directory: string }[]; sessions: { appId?: string; projectId?: string }[]; transcripts?: Record<string, string> };
  const owner = scenario.sessions.find((s) => s.appId === READY)!.projectId;
  scenario.projects = scenario.projects.map((p) => (p.id === owner ? { ...p, directory: project } : p));
  if (scenario.transcripts) scenario.transcripts = Object.fromEntries(Object.entries(scenario.transcripts).map(([id, file]) => [id, id.startsWith('_') ? file : resolve(dirname(path), file)]));
  const copy = join(userData, 'scenario.json');
  writeFileSync(copy, JSON.stringify(scenario));
  return `stub:${copy}`;
}

// The scenario launch with the widget backend and the CLI stub: the harness's window (`harness: '1'`, the widgets page),
// or the product's (`'0'`: the panel's summary, and Customize, whose READY project is the scratch one), from the same
// harness build. U11a (Mac run 43405665313): `'index'` is the product's window in launch mode index with the CLI stub and
// no scenario or widget backend, for a New chat: in launch mode scenario a new tab is a bare id with no setup intent
// (app/scenario-session-creator.ts), which every dialog reads as a started session; only `session.create` makes the
// intent an unstarted tab is.
async function withBackend(harness: '0' | '1' | 'index', use: (maws: BackendLaunch) => Promise<void>): Promise<void> {
  const userData = realpathSync(mkdtempSync(join(tmpdir(), 'maws-e2e-')));
  const project = join(userData, 'project');
  mkdirSync(project);
  const cli = writePluginCliStub(userData, stubStart(scratchMarketplace(join(userData, 'market'), { name: MARKET, plugins: MARKET_PLUGINS })));
  try {
    const source = harness === '0' ? scenarioHere(userData, project) : SCENARIO;
    const env: Record<string, string> = harness === 'index' ? { MAWS_HARNESS: '0', MAWS_E2E_ENGINE_BIN: cli.bin } : { MAWS_HARNESS: harness, MAWS_SESSION_SOURCE: source, MAWS_SCENARIO_CLOCK: 'manual', MAWS_WIDGET_BACKEND: 'fixtures', MAWS_E2E_ENGINE_BIN: cli.bin };
    const maws = await launchMaws({ userData, env });
    try {
      await use(Object.assign(maws, { cli, project }));
    } finally {
      await maws.cleanup();
    }
  } finally {
    rmSync(userData, { recursive: true, force: true });
  }
}

const test = base.extend<{ backend: BackendLaunch; appBackend: BackendLaunch; chatBackend: BackendLaunch; replay: MawsLaunch }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the fixtures argument to be destructured
  backend: async ({}, use, testInfo) => {
    testInfo.skip(!HARNESS_BUILT, 'the widgets page needs a harness build (pnpm e2e:widgets)');
    await withBackend('1', use);
  },
  // eslint-disable-next-line no-empty-pattern -- as above
  appBackend: async ({}, use, testInfo) => {
    testInfo.skip(!HARNESS_BUILT, 'the widgets group runs on a harness build (pnpm e2e:widgets)');
    await withBackend('0', use);
  },
  // eslint-disable-next-line no-empty-pattern -- as above
  chatBackend: async ({}, use, testInfo) => {
    testInfo.skip(!HARNESS_BUILT, 'the widgets group runs on a harness build (pnpm e2e:widgets)');
    await withBackend('index', use);
  },
  // eslint-disable-next-line no-empty-pattern -- as above
  replay: async ({}, use, testInfo) => {
    testInfo.skip(!HARNESS_BUILT, 'the widgets page needs a harness build (pnpm e2e:widgets)');
    const maws = await launchMaws({ env: { MAWS_HARNESS: '1', MAWS_ENGINE_REPLAY: '1' } });
    try {
      await use(maws);
    } finally {
      await maws.cleanup();
    }
  },
});

type WidgetsWindow = Window & { __maws_widgets: WidgetsHarnessApi; __c11: { batches: { appSessionId: string; events: SessionEvent[] }[]; operations: OperationEvent[] } };

async function openPage(page: Page, pane: WidgetsPane): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as Partial<WidgetsWindow>;
    if (!w.__c11) {
      const log = { batches: [] as unknown[], operations: [] as unknown[] };
      w.__c11 = log as WidgetsWindow['__c11'];
      window.maws.on('session.eventBatch', (payload) => log.batches.push(payload));
      window.maws.on('session.operation', (payload) => log.operations.push(payload));
    }
    location.hash = 'widgets';
  });
  await page.waitForFunction(() => (window as unknown as Partial<WidgetsWindow>).__maws_widgets !== undefined);
  await page.evaluate((p) => (window as unknown as WidgetsWindow).__maws_widgets.show(p), pane);
}

const widget = (page: Page, name: string): Locator => page.locator(`[data-widget="${name}"]`);
// The value beside a key of a widget's key/value list.
const valueOf = (scope: Locator, label: string): Locator => scope.getByRole('term').filter({ hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd[1]');
// The word cut (P597 to P599): `/usage` reads the session's cost at rest, its times, lines and models behind a closed
// Details, and no longer prints the engine's `rate_limits_available` line.
async function expectUsageRead(usage: Locator): Promise<void> {
  await expect(valueOf(usage, 'Cost')).toHaveText(/^\$\d+\.\d+$/);
  await expect(usage.locator('details')).not.toHaveAttribute('open');
  await expect(valueOf(usage, 'API time')).toHaveCount(0); // folded away, out of the accessibility tree
  await expect(usage).not.toContainText('rate_limits_available');
}
// The word cut (P643): an empty working tree's diff reads its line counts alone, with no file count and no scope word.
async function expectDiffLine(diff: Locator): Promise<void> {
  await expect(diff.getByText('+0 −0', { exact: true })).toBeVisible();
  await expect(diff).not.toContainText(/0 files|working tree/);
}
const pick = (page: Page, name: string) => page.evaluate((n) => (window as unknown as WidgetsWindow).__maws_widgets.open(n), name);
type BackendGlobal = { __maws_widget_backend: WidgetBackend };
const holdOperations = (maws: MawsLaunch, held: boolean) => maws.app.evaluate((_, on) => (globalThis as unknown as BackendGlobal).__maws_widget_backend.holdOperations(on), held);
const settleOperations = (maws: MawsLaunch) => maws.app.evaluate(() => (globalThis as unknown as BackendGlobal).__maws_widget_backend.settleOperations());

// ---- E8: plugin management over the CLI stub ------------------------------------------------------------------------

// The session's status pointed at the scratch project, so the CLI the host runs has a directory to run in.
const inProject = (maws: BackendLaunch) =>
  maws.app.evaluate((_, [id, cwd]) => void (globalThis as unknown as BackendGlobal).__maws_widget_backend.emitStatus(id as never, { cwd }), [READY, maws.project] as const);
// `/plugins` in the product window, where Open Discover has Customize to open: the session's tab, then the command at its
// composer.
async function openSessionPlugins(maws: BackendLaunch): Promise<Locator> {
  const { page } = maws;
  await (await sidebarRow(page, { appSessionId: READY })).click();
  await inProject(maws);
  await page.locator('[data-region="main"]').getByRole('textbox', { name: 'Message' }).click();
  await page.keyboard.type('/plugins');
  await expect(page.getByRole('listbox', { name: 'Commands' }).locator('[role="option"][aria-selected="true"]')).toContainText('/plugins');
  await page.keyboard.press('Enter');
  const w = widget(page, 'plugins').and(page.locator(':not([data-widget-variant="embedded"])')); // the modal, not Customize's
  await expect(w.locator('[data-plugins-section="my-items"]')).toBeVisible();
  return w;
}
const configHome = (maws: MawsLaunch) => join(maws.userData, 'claude-config');
// The stub's calls that changed something (no listing), each argv after the binary.
const mutations = (maws: BackendLaunch) => stubCalls(maws.cli).filter((argv) => argv[0] === 'plugin' && !argv.includes('list'));
// P2-B M3: My items draws one row per plugin, at its representative installation's scope (`data-plugin-scope`); the word
// cut (G215, ruled): the row ends in its "Enable <name>" switch, off when the CLI lists it not enabled here, where
// "Disabled" and the overflow's Turn on or off stood; the overflow keeps Update and Uninstall….
const installedRow = (w: Locator, id: string, scope = 'user') => w.locator(`[data-plugins-section="my-items"] [data-plugin-row="${id}"][data-plugin-scope="${scope}"]`);
// A dialog layer that has just opened takes Esc and an outside press once its mount effects have run (the focus is
// inside it) and the timer turn after them has passed: Radix's dismissable layer arms its outside-press listener on a
// zero-delay timer from that effect, so a press dispatched before that turn reaches no listener and is lost (the board
// 523 scene's press on Mac run 43405665313). A zero-delay timer set after the focus is seen runs after the layer's.
async function layerTakesInput(layer: Locator): Promise<void> {
  await expect.poll(() => layer.evaluate((node) => node.contains(document.activeElement)), { message: 'the layer holds the focus' }).toBe(true);
  await layer.page().evaluate(() => new Promise<void>((done) => setTimeout(done, 0)));
}
async function expectListed(w: Locator, id: string, scope = 'user', enabled = true): Promise<void> {
  const row = installedRow(w, id, scope);
  await expect(row).toBeVisible();
  await expect(rowSwitch(row)).toHaveAttribute('aria-checked', String(enabled));
  await expect(row.getByText('Disabled', { exact: true })).toHaveCount(0); // the word cut (G215): the switch says it
}
// The row's own switch (G215), named "Enable <name>"; Turn on and Turn off are its presses now.
const rowSwitch = (row: Locator) => row.getByRole('switch', { name: /^Enable / });
async function rowAction(row: Locator, item: string): Promise<void> {
  await row.getByRole('button', { name: /^More actions for / }).click();
  await row.page().getByRole('menuitem', { name: item, exact: true }).click();
}
const sheetOf = (page: Page, action: string) => page.locator(`[data-plugins-sheet="${action}"]`);
// The commands and the files they write sit behind a sheet's Details, closed at every opening (the owner's ruling,
// 2026-10-25); the second sheet, for a marketplace-declared command, has none: its command is in view.
const detailsOf = (sheet: Locator) => sheet.getByRole('button', { name: 'Details', exact: true });
async function openDetails(sheet: Locator): Promise<void> {
  await expect(sheet.locator('[data-plugins-details], [data-plugins-argv]').first()).toBeVisible(); // plugins.env answered
  const details = detailsOf(sheet);
  if ((await details.count()) > 0 && (await details.getAttribute('aria-expanded')) === 'false') await details.click();
  await expect(sheet.locator('[data-plugins-argv]')).toBeVisible();
}
const argvOf = async (sheet: Locator) => {
  await openDetails(sheet);
  return JSON.parse((await sheet.locator('[data-plugins-argv]').getAttribute('data-plugins-argv')) ?? 'null') as string[];
};
// A row's own status line (the widget holds several).
const lineOf = (row: Locator) => row.getByRole('status');
// P4-AGG Decision Log 10: `/plugins` finds new plugins through Open Discover, which closes it and opens Customize ›
// Plugins › Discover for the session's directory: main's catalog over the engine's reads (the stub's here; under
// MAWS_E2E the network sources are offline), whose cards install through E8's sheet. Customize is the product window's,
// so the case through Discover runs there (`appBackend`, `openSessionPlugins`); the harness page has no main area. UX wave U7b (O-40):
// Customize is a page beside the sidebar, not a main tab. UX wave U11c: its view (My items | Discover) and its kind (Show)
// are the page's head; Open Discover lands on Discover with Show: Plugins, and the head's tools, the plugins' body and
// Discover's pane are all found in the page (support/customize.ts).
const allOf = (w: Locator) => w.locator('[data-discover="plugins"] [data-catalog-results]').last(); // All, on the home
async function openDiscover(w: Locator): Promise<Locator> {
  // the word cut (P655): Discover plugins is the Add menu's first row, where the head's Open Discover stood
  await expect(w.getByRole('button', { name: 'Open Discover' })).toHaveCount(0);
  await w.getByRole('button', { name: 'Add', exact: true }).click();
  const first = w.page().getByRole('menuitem').first();
  await expect(first).toHaveText('Discover plugins');
  await first.click();
  await expect(w).toBeHidden();
  await expect(pageRegion(w.page())).toHaveAttribute('data-destination', 'customize');
  const customize = customizePage(w.page());
  await expect(customize).toHaveAttribute('data-customize-view', 'discover');
  await expect(customize).toHaveAttribute('data-customize-show', 'plugins');
  await expect(allOf(customize).locator('[data-catalog-grid] [data-catalog-card]').first()).toBeVisible({ timeout: 30_000 });
  return customize;
}
async function toMyItems(w: Locator): Promise<void> {
  // Customize's view switch, in its head (Show kept: Plugins); `/plugins` is My items alone (Decision Log 10)
  const view = w.locator('[data-customize-header]').getByRole('radiogroup', { name: 'Library', exact: true }).getByRole('radio', { name: 'My items', exact: true });
  if ((await view.count()) > 0) await view.click();
  await expect(w.locator('[data-plugins-section="my-items"]')).toBeVisible();
}
// A plugin's card in All, by the `<plugin>@<marketplace>` the engine installs: its install name and the marketplace
// its route installs from (the card's own id is the catalog's identity).
const cardOf = (w: Locator, id: string) => {
  const [name, marketplace] = id.split('@');
  return allOf(w).locator(`[data-catalog-grid] [data-catalog-card][data-install-name="${name}"][data-install-marketplace="${marketplace}"]`);
};
const addOn = (card: Locator) => card.locator('[data-catalog-add]').click();

test.describe('interactive', () => {
  test('every name opens a widget from the palette, none listed as unavailable; Save as… writes the export, and Mention reaches the composer', async ({ backend }) => {
    const { page, app } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    await inProject(backend); // E8: /plugins reads the CLI stub in the session's directory
    const message = page.getByRole('textbox', { name: 'Message' });
    await expect(message).toBeVisible();
    const commands = page.getByRole('listbox', { name: 'Commands' });
    const chosen = commands.locator('[role="option"][aria-selected="true"]');
    // what a read with something in it draws: the replay below has these two empty, and a row their schemas refuse is dropped
    // without a word
    const drawn: Record<string, string> = { hooks: 'echo MAWS_POSTHOOK' /* pass2/hooks seq 46 */, config: 'dialogExpiry' /* pass2/dialogs seq 58 */ };
    for (const name of NAMES) {
      await message.click();
      await page.keyboard.type(`/${name}`);
      await expect(chosen, name).toContainText(`/${name}`);
      await expect(chosen, name).not.toHaveAttribute('aria-disabled', 'true');
      if (name === 'reload-plugins') await holdOperations(backend, true); // its dialog runs the reload at once (P751)
      await page.keyboard.press('Enter');
      if (name === 'reload-plugins') {
        // the word cut (P751): the dialog runs the reload itself under a quiet spinner, with no button or line of its
        // own, says the answer once in a toast and closes
        const dialog = page.locator('[data-widget-dialog="reload-plugins"]');
        await expect(dialog.getByRole('progressbar', { name: 'Reloading plugins…' })).toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Reload plugins', exact: true })).toHaveCount(0); // not its Close
        await expect.poll(() => settleOperations(backend)).toBe(1);
        await expect(page.getByText('Plugins reloaded', { exact: true })).toBeVisible();
        await expect(widget(page, name)).toHaveCount(0);
        await holdOperations(backend, false);
        continue;
      }
      if (name === 'model' || name === 'effort' || name === 'fast') {
        // W3: the model selector, in the toolbar model chip's menu, on the view its name opens; a menu, so no frame or foot
        await expect(widget(page, name)).toBeVisible();
        await expect(widget(page, name)).toHaveAttribute('data-model-selector', name === 'model' ? 'model' : 'effort');
        await expect(page.getByRole('dialog', { name: 'Model and effort' })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(widget(page, name)).toBeHidden();
        continue;
      }
      if (name === 'btw') {
        // UX wave U4a (M7's decisions; `openSideQuestions` in side/btw.ts): on a session that can take a question now
        // (`canAskSide`), a pick of `/btw` hands itself to the session's side chat card and closes before its dialog is
        // drawn. This harness mounts the composer alone and no card, so what this scene proves here is the hand-off: the
        // pick is taken and no dialog stays. The card itself is proven where the app mounts it, `e2e/side.spec.ts` scene 5
        // (a bare `/btw` picked from the palette opens the card with its field focused).
        await expect(page.locator('[data-widget-dialog="btw"]')).toHaveCount(0);
        await expect(widget(page, name)).toHaveCount(0);
        await expect.poll(async () => (await message.textContent()) ?? '').toBe('');
        continue;
      }
      if (name === 'rename') {
        // no title: C10's rename dialog (the session action C10 registers), not a widget of C11's
        const dialog = page.getByRole('dialog', { name: 'Rename' });
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        continue;
      }
      // W3 (C6, charter §5.4 as amended 2026-10-01): a floating dialog, never in the composer's box
      const dialog = page.locator(`[data-widget-dialog="${name}"]`);
      await expect(dialog.locator(`[data-widget="${name}"]`)).toBeVisible();
      const words = drawn[name];
      if (words) await expect(widget(page, name), `${name} draws the engine’s answer`).toContainText(words);
      await expect(page.locator('[data-composer]').locator('[data-widget]')).toHaveCount(0);
      await page.keyboard.press('Escape'); // the frame took focus when it opened
      await expect(widget(page, name)).toBeHidden();
      await expect(message).toBeFocused(); // the keyboard back in the composer
    }

    // Save as… writes the engine's text, as written, through main's dialog
    const target = join(backend.userData, 'export.txt');
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as typeof dialog.showSaveDialog;
    }, target);
    await pick(page, 'export'); // reads.jsonl seq 84
    const exported = widget(page, 'export');
    await expect(exported).toContainText('2026-09-28-022217-reply-with-exactly-ok.txt');
    await exported.getByRole('button', { name: 'Save as…' }).click();
    // the word cut (P640): Copy's live region is mounted empty beside it, so the saved line is the status that names it
    await expect(exported.getByRole('status').filter({ hasText: 'Saved to' })).toHaveText(`Saved to ${target}`);
    expect(readFileSync(target, 'utf8')).toBe('\n❯ Reply with exactly OK\n\n  Thought for 1s (ctrl+o to expand)\n\n⏺ OK');

    // Mention closes the list and puts the agent in the composer
    await pick(page, 'agents'); // pass2/auto-routed.jsonl seq 4
    await widget(page, 'agents').getByRole('list', { name: 'Agents' }).getByRole('listitem').filter({ hasText: 'Explore' }).getByRole('button', { name: 'Mention' }).click();
    await expect(widget(page, 'agents')).toBeHidden();
    await expect(message).toContainText('@agent-Explore');
    expect(backend.consoleErrors()).toEqual([]);
  });
});

test.describe('replay conformance', () => {
  test('reads: the driver issues the recorded frames and the widgets render the answers', async ({ replay }) => {
    const { page } = replay;
    const id = 'c11-widgets-reads';
    await openPage(page, null);
    await launchReady(page, id, READS);
    await page.evaluate((p) => (window as unknown as WidgetsWindow).__maws_widgets.show(p), { appSessionId: id, mode: 'passive' as const });
    const events = () => page.evaluate((sid) => (window as unknown as WidgetsWindow).__c11.batches.filter((b) => b.appSessionId === sid).flatMap((b) => b.events.map((e) => e.kind)), id);

    value(await invoke(page, 'session.send', { appSessionId: id, content: 'Reply with exactly OK' })); // seq 4
    await expect.poll(async () => (await events()).includes('turn.ended')).toBe(true); // seq 51
    const read = (command: string, input: Record<string, unknown>) => page.evaluate(([c, i]) => (window as unknown as WidgetsWindow).__maws_widgets.read(c, i), [command, { appSessionId: id, ...input }] as const);

    await read('session.getUsage', {}); // seq 52
    await expectUsageRead(widget(page, 'usage'));
    await read('session.getContextUsage', { detail: 'summary' }); // seq 56: the compact widget's read
    await expect(widget(page, 'compact')).toContainText('21,508 of 200,000 · 11% · autocompact at 167,000');
    await read('session.getSettings', {}); // seq 59
    await expect(widget(page, 'config').getByText('Defaults only', { exact: true })).toBeVisible(); // the word cut (P606)
    // P609: Applied leaves the model (and the effort) to the model chip; the advisor and Ultracode are what it reads
    await expect(valueOf(widget(page, 'config'), 'Ultracode')).toHaveText('off');
    await expect(valueOf(widget(page, 'config'), 'Advisor')).toHaveText('none');
    await expect(widget(page, 'config')).not.toContainText('claude-haiku-4-5-20251001');
    await read('session.listPermissionRules', {}); // seq 62: the empty state
    await expect(widget(page, 'permissions').getByText('No rules', { exact: true })).toBeVisible(); // the word cut (P584)
    await expect(widget(page, 'permissions').getByRole('list', { name: 'Workspace directories' })).toContainText('/private/tmp/maws-probe-35ZnCO');
    await read('session.getHooksListing', {}); // seq 65
    await expect(widget(page, 'hooks')).toContainText('No hooks configured');
    await read('session.getMemoryDialog', {}); // seq 68
    await expect(widget(page, 'memory')).toContainText('not created'); // the word cut (P623)
    await read('session.getSkillsDialog', {}); // seq 71: empty, so the catalogue's skills
    await expect(widget(page, 'skills').getByRole('list', { name: 'Skills' }).getByRole('listitem')).toHaveCount(18);
    await read('session.getSandboxDialog', {}); // seq 74
    await expect(widget(page, 'sandbox')).toContainText('Sandbox off');
    await read('session.getStatus', {}); // seq 77
    await expect(valueOf(widget(page, 'status').getByRole('region', { name: 'Environment' }), 'Auto mode server')).toHaveText('Disabled');
    await read('session.getWorkspaceDiff', {}); // seq 80
    await expectDiffLine(widget(page, 'diff'));
    await read('session.exportConversation', {}); // seq 83
    await expect(widget(page, 'export')).toContainText('2026-09-28-022217-reply-with-exactly-ok.txt');
    await expect(widget(page, 'export')).toContainText('❯ Reply with exactly OK');

    // C3's second case, as the probe recorded it (no C11 widget renders these: the rename widget is C10's dialog)
    const { opId } = value(await invoke(page, 'session.generateTitle', { appSessionId: id, description: 'Protocol probe', persist: false })); // seq 86
    await expect
      .poll(() => page.evaluate((op) => (window as unknown as WidgetsWindow).__c11.operations.find((o) => o.opId === op)?.outcome, opId))
      .toEqual({ ok: true, value: { title: 'Protocol probe' } }); // seq 87
    expect((await invoke(page, 'session.renameSession', { appSessionId: id, title: 'MAWS protocol probe' })).ok).toBe(true); // seq 89
    await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: id })).process).toBe('exited'); // the meta exit, seq 92
    const status = value(await invoke(page, 'session.status', { appSessionId: id }));
    expect(readFileSync(status.journalPath, 'utf8')).not.toContain('replay_mismatch');
    expect(replay.consoleErrors()).toEqual([]);
  });
});

// ---- E8: plugins and marketplaces, managed through the engine's CLI ----------------------------------------------------
// E8 execution document, M3's action-to-proof matrix, the stub e2e column. The host runs the plugin CLI stub as the
// engine binary (MAWS_E2E_ENGINE_BIN), so the widget, the confirm sheet, the X2 surface, the host's runner and its result
// parsing are the product's own; the stub keeps its registry in a state file and logs every argv it ran (`calls.log`).
// The scenario's sessions have no host process, so a change reloads no session, and a result line says only the CLI's
// result (the word cut, P731: only the sessions a reload fell short in are named).
test.describe('plugin management (E8)', () => {
  test('over the Plugins dialog, Esc and then a press outside close a confirmation alone (board 523); an install from a Discover card shows the CLI’s progress, then its result, and the CLI ran the sheet’s argv', async ({ appBackend: backend }) => {
    const { page } = backend;
    const plugins = await openSessionPlugins(backend);
    // A point of the window outside both layers: left of the dialog, at its middle.
    const box = (await page.locator('[data-widget-dialog="plugins"]').boundingBox())!;
    const point = { x: Math.floor(box.x / 2), y: Math.floor(box.y + box.height / 2) };
    const confirmation = sheetOf(page, 'uninstall');
    const painted = page.locator('[data-scrim].bg-scrim'); // the backdrops that dim the window: one, however many layers are open
    for (const [how, leave] of [['Esc', () => page.keyboard.press('Escape')], ['a press outside', () => page.mouse.click(point.x, point.y)]] as const) {
      await rowAction(installedRow(plugins, 'e8-tools@e8-scratch'), 'Uninstall…');
      await expect(confirmation).toBeVisible();
      await expect(painted, 'the window is dimmed once').toHaveCount(1);
      await expect(page.locator('[data-sheet-scrim]'), 'by the confirmation’s backdrop').toHaveClass(/\bbg-scrim\b/);
      await layerTakesInput(confirmation);
      await leave();
      await expect(confirmation, `${how} closes the confirmation`).toBeHidden();
      await expect(plugins, `${how} leaves the dialog`).toBeVisible();
      await expect(painted, 'the dialog’s backdrop dims it again').toHaveCount(1);
      await expect.poll(() => page.evaluate(() => document.querySelector('[data-widget-dialog]')?.contains(document.activeElement) ?? false), { message: `after ${how}, the dialog holds the keyboard` }).toBe(true);
    }

    const w = await openDiscover(plugins);
    const card = cardOf(w, 'e8-probe@e8-scratch');
    await addOn(card);
    const sheet = sheetOf(page, 'install');
    await expect(sheet.getByRole('heading', { name: 'Install e8-probe@e8-scratch?' })).toBeVisible();
    const argv = await argvOf(sheet);
    expect(argv).toEqual(['plugin', 'install', 'e8-probe@e8-scratch', '--scope', 'user', '--json']);
    await expect(sheet.locator('[data-plugins-argv]')).toHaveText('claude plugin install e8-probe@e8-scratch --scope user --json');
    const home = configHome(backend);
    await expect(sheet.getByRole('list', { name: "The engine's CLI writes:" }).getByRole('listitem')).toHaveText([`${home}/settings.json`, `${home}/plugins/installed_plugins.json`, `${home}/plugins/cache/e8-scratch/e8-probe/<version>/`, `${home}/plugins/cache/<any-marketplace>/<dependency>/`, `${home}/.claude.json › declinedPlugins`]);
    expect(mutations(backend)).toEqual([]); // nothing ran before the confirm

    backend.cli.hold(true);
    await sheet.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(lineOf(card)).toHaveText('Holding install e8-probe@e8-scratch --scope user (plugin CLI stub)'); // the CLI's progress line
    await expect(card.getByRole('button', { name: 'Stop' })).toBeVisible();
    backend.cli.hold(false);
    // catalog.changed after the change: the catalog reads it installed here, and its card keeps the result
    await expect(card).toHaveAttribute('data-installed', 'here');
    await expect(lineOf(card)).toHaveText('Successfully installed plugin: e8-probe@e8-scratch (scope: user)');
    await toMyItems(w);
    await expectListed(w, 'e8-probe@e8-scratch');
    expect(mutations(backend)).toEqual([argv]); // G4: exactly the argument list the sheet showed
    expect(backend.consoleErrors()).toEqual([]);
  });

  // UX wave U11a (§D, l8-settings-03; A4): a New chat with nothing sent lists what is configured on disk for its folder,
  // read by this Mac's engine host from the scratch project and config home (invented names): "+" › Connectors and the
  // Connectors dialog the project's `.mcp.json` server with its scope, `/skills` the project's and the person's skills
  // with Use in chat inserting `/<name> `, `/plugins` the CLI's installed plugin under "Not observed yet" alone; none says
  // "Available once the session starts", and nothing starts the chat. In launch mode index (`chatBackend`): the New chat
  // is `session.create`'s, a setup intent on the scratch project. UX wave U11h
  // (docs/doperpowers/plans/2026-11-14-ux-wave-U11h-plugin-connectors.md, H8): a plugin installed in the config home
  // (`installed_plugins.json`, its folder with a manifest and a `.mcp.json`) brings a remote connector, which the submenu
  // and the dialog list after the configured one "from <plugin>" (the key's own name: the "+" menu runs no plugin CLI),
  // and the dialog's line no longer says that connectors from plugins show only once the chat starts.
  test('a New chat lists its folder’s connectors, skills and plugins before the first message, and Use in chat inserts the skill', async ({ chatBackend: backend }) => {
    const { page, project } = backend;
    const write = (path: string, text: string) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    };
    write(join(project, '.mcp.json'), JSON.stringify({ mcpServers: { 'fx-docs': { type: 'http', url: 'https://docs.example.test/mcp' } } }));
    write(join(project, '.claude', 'skills', 'fx-review', 'SKILL.md'), '---\nname: fx-review\ndescription: Review the change\n---\nReply with one word.\n');
    write(join(configHome(backend), 'skills', 'fx-mine', 'SKILL.md'), '---\nname: fx-mine\ndescription: A skill of your own\n---\nReply with one word.\n');
    const relay = join(configHome(backend), 'plugins', 'cache', 'fx-shelf', 'fx-relay', '0.1.0');
    write(join(relay, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'fx-relay', version: '0.1.0', description: 'One remote connector' }));
    write(join(relay, '.mcp.json'), JSON.stringify({ mcpServers: { 'fx-notes': { type: 'http', url: 'https://notes.example.com/mcp' } } }));
    write(join(configHome(backend), 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'fx-relay@fx-shelf': [{ scope: 'user', installPath: relay, version: '0.1.0' }] } }));
    await expect.poll(async () => value(await invoke(page, 'engine.hostState', undefined)).state, { timeout: 20_000, message: 'the engine host is ready' }).toBe('ready');
    const { name } = value(await invoke(page, 'session.projects.add', { directory: project }));
    await openProject(page, name);
    await newChatIn(page, name);
    await expectNewChatInFront(page, name); // the word cut (W86): the page's heading for a screen reader alone
    const tab = value(await invoke(page, 'session.intent.list', undefined)).intents.at(-1)!.appSessionId;
    const main = page.locator('[data-region="main"]');
    const notYet = 'Available once the session starts';

    // "+" › Connectors: the configured connector with its scope, then the plugin's from its plugin; then the dialog, one
    // row each with no switch
    await main.getByRole('button', { name: 'Add files, photos or commands' }).click();
    await page.getByRole('menuitem', { name: 'Connectors', exact: true }).hover();
    await expect(page.getByRole('menuitem').filter({ hasText: 'fx-docs' })).toContainText('project scope');
    await expect(page.getByRole('menuitem').filter({ hasText: 'fx-notes' })).toContainText('from fx-relay');
    await page.getByRole('menuitem', { name: /^In this chat…/ }).click(); // the word cut (C18): the Connectors submenu names it
    const connectors = widget(page, 'mcp');
    await expect(connectors.locator('[data-before-start]')).toHaveText(`Configured for ${name}`); // the word cut (P573, ruled)
    await expect(connectors.locator('[data-mcp-server="fx-docs"] [data-connector-state]')).toHaveText('project scope');
    await expect(connectors.locator('[data-mcp-server="fx-notes"] [data-connector-state]')).toHaveText('from fx-relay');
    await expect(connectors.getByRole('switch')).toHaveCount(0);
    await expect(connectors).not.toContainText(notYet);
    await page.keyboard.press('Escape');
    await expect(connectors).toBeHidden();

    // /skills: the skills on disk in Customize's groups; Use in chat puts `/fx-review ` in the composer and sends nothing
    const message = main.getByRole('textbox', { name: 'Message' });
    await message.click();
    await page.keyboard.type('/skills');
    await expect(page.getByRole('listbox', { name: 'Commands' }).locator('[role="option"][aria-selected="true"]')).toContainText('/skills');
    await page.keyboard.press('Enter');
    const skills = widget(page, 'skills');
    await expect(skills.locator('[data-before-start]')).toHaveText(`On disk for ${name}`); // the word cut (P744)
    await expect(skills.locator('[data-skills-group="here"] [data-skill-row="fx-review"]')).toBeVisible();
    await expect(skills.locator('[data-skills-group="yours"] [data-skill-row="fx-mine"]')).toBeVisible();
    await expect(skills.getByRole('button', { name: 'Reload skills' })).toHaveCount(0);
    await expect(skills).not.toContainText(notYet);
    await skills.locator('[data-skill-row="fx-review"]').getByRole('button', { name: 'Use in chat' }).click();
    await expect(skills).toBeHidden();
    await expect(message).toContainText('/fx-review');

    // /plugins: the CLI's installed plugin, under the loaded line's "Not observed yet" alone
    await message.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('/plugins');
    await expect(page.getByRole('listbox', { name: 'Commands' }).locator('[role="option"][aria-selected="true"]')).toContainText('/plugins');
    await page.keyboard.press('Enter');
    const plugins = widget(page, 'plugins').and(page.locator(':not([data-widget-variant="embedded"])'));
    await expect(plugins.locator('[data-plugins-loaded]')).toHaveText('Not observed yet');
    await expectListed(plugins, `e8-tools@${MARKET}`);
    await expect(plugins).not.toContainText(notYet);
    // nothing started the chat: its setup intent stands and no session record has its id
    expect(value(await invoke(page, 'session.intent.list', undefined)).intents.map((i) => i.appSessionId)).toContain(tab);
    expect(value(await invoke(page, 'session.list', { includeArchived: true })).sessions.map((r) => r.appId)).not.toContain(tab);
    expect(backend.consoleErrors()).toEqual([]);
  });
});

// C11's widgets end to end (C11 execution document, Acceptance item 2), on the harness's `#widgets` page; the page needs
// a harness build (`pnpm e2e:widgets` builds one and runs this file; under a plain build the cases skip). Two groups.
// Interactive: C7's composer over a scenario session (C5's `nine-sessions`), every read answered in main by the
// fixture-backed widget backend (MAWS_WIDGET_BACKEND=fixtures) from the probe's recorded answers, whatever the order;
// the cases type `/` in the composer, open widgets, and read the backend's call log in main for the payloads the
// widgets' own interactions produced. Replay conformance: C3's strict replay behind a launched session, the widgets
// mounted passively, and a scripted driver issuing exactly the fixture's recorded frames in order through
// `window.__maws_widgets.read` (the widgets' own query under their own keys) and `window.maws.invoke`; the replay ends
// on any unrecorded write, so its reaching the fixture's `meta exit` is the proof nothing else was written.
// M2 holds the read half of the interactive group and the `reads.jsonl` case; M3 the mutating half and
// `auto-routed-controls`.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import type { SessionEvent } from '@shared/graph/events';
import type { OperationEvent } from '@shared/engine/operations';
import type { WidgetsHarnessApi, WidgetsPane } from '../src/renderer/src/harness/widgets/api';
import type { WidgetBackend } from '../test/support/widget-backend';
import { ownerShapedState, scratchMarketplace, stubCalls, writePluginCliStub, type PluginCliStub, type StubPlugin, type StubState } from '../test/support/plugin-cli-stub';
import { groupAlive } from '../test/support/process-group';
import { KILL_GRACE_MS } from '../src/engine-host/plugins/runner';
import { addressed } from './support/address';
import { invoke, launchReady, value } from './support/c7-replay';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { newChatIn, openProject, sidebarRow } from './support/sidebar';
import { unfoldInfoGroup } from './support/session-info';
import { pageRegion, unfoldSessionCard } from './support/shell';
import { customizePage } from './support/customize';
import { trackPluginReads } from './support/plugins-live';
import { expectNewChatInFront } from './support/screen-reader-only';

// A packaged app is built without the harness (`pnpm build:app`), whatever `out/` holds now.
const HARNESS_BUILT = !process.env.MAWS_E2E_EXECUTABLE && existsSync(join(REPO_ROOT, 'out/renderer/harness.html'));

const SCENARIO = 'stub:test/fixtures/shell/nine-sessions.json';
const READY = 'app-7412a115'; // ready, idle, routed through the relay
const READS = 'spikes/protocol-probe/fixtures/reads.jsonl';
const CONTROLS = 'test/fixtures/engine/auto-routed-controls.jsonl'; // pass2/auto-routed without the unissuable fork_conversation pair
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
// A row's action drawn on pointing or focus within it (`ON_HOVER`, styles/app.css) read at rest: the pointer parked off
// the dialog and the keyboard on the frame's own close button, so neither the e2e window's cursor nor the dialog's
// opening focus reveals it
async function atRest(page: Page, frame: Locator): Promise<void> {
  await page.mouse.move(1, 1);
  await frame.getByRole('button', { name: /^Close / }).first().focus();
}
// The value beside a key of a widget's key/value list.
const valueOf = (scope: Locator, label: string): Locator => scope.getByRole('term').filter({ hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd[1]');
// The word cut (N148): a Connectors switch row's note, what the switch reaches and where the engine records it.
const REACH = /^A switch here is for this chat, and every session started in .+ afterwards\. The engine records it in ~\/\.claude\.json\.$/;
// The word cut (P597 to P599): `/usage` reads the session's cost at rest, its times, lines and models behind a closed
// Details, and no longer prints the engine's `rate_limits_available` line.
async function expectUsageRead(usage: Locator, cost: string | RegExp = /^\$\d+\.\d+$/): Promise<void> {
  await expect(valueOf(usage, 'Cost')).toHaveText(cost);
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
const calls = (maws: MawsLaunch) => maws.app.evaluate(() => (globalThis as unknown as { __maws_widget_backend: WidgetBackend }).__maws_widget_backend.calls.map((c) => ({ subtype: c.subtype, input: c.input })));
// M3: the log with each call's X2 command (a prompt and a rename are no controls of the table), and the backend's handle.
const commandsOf = (maws: MawsLaunch) => maws.app.evaluate(() => (globalThis as unknown as { __maws_widget_backend: WidgetBackend }).__maws_widget_backend.calls.map((c) => ({ command: c.command, input: c.input })));
type BackendGlobal = { __maws_widget_backend: WidgetBackend };
const holdOperations = (maws: MawsLaunch, held: boolean) => maws.app.evaluate((_, on) => (globalThis as unknown as BackendGlobal).__maws_widget_backend.holdOperations(on), held);
const settleOperations = (maws: MawsLaunch) => maws.app.evaluate(() => (globalThis as unknown as BackendGlobal).__maws_widget_backend.settleOperations());
const typeCommand = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).click();
  await page.keyboard.type(text); // the space after the name closes the palette
  await expect(page.getByRole('listbox', { name: 'Commands' })).toBeHidden();
  await page.keyboard.press('Enter'); // the line's widget opens with its argument
};

// ---- E8: plugin management over the CLI stub ------------------------------------------------------------------------

// The session's status pointed at the scratch project, so the CLI the host runs has a directory to run in.
const inProject = (maws: BackendLaunch) =>
  maws.app.evaluate((_, [id, cwd]) => void (globalThis as unknown as BackendGlobal).__maws_widget_backend.emitStatus(id as never, { cwd }), [READY, maws.project] as const);
async function openPlugins(maws: BackendLaunch): Promise<Locator> {
  await openPage(maws.page, { appSessionId: READY, mode: 'interactive' });
  await inProject(maws);
  await pick(maws.page, 'plugins');
  const w = widget(maws.page, 'plugins');
  await expect(w.locator('[data-plugins-section="my-items"]')).toBeVisible(); // P2-B M3: the library's My items
  return w;
}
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
// A change to the scratch marketplace's plugins: the stub's registry and the marketplace's folder, as a real change moves
// both the engine's listing and the files main's catalog reads (each marketplace's manifest, beside the listing).
function changeMarket(cli: PluginCliStub, change: (plugins: StubPlugin[]) => StubPlugin[]): void {
  const state = cli.state();
  const marketplaces = state.marketplaces.map((m) => (m.name === MARKET ? { ...m, plugins: change(m.plugins) } : m));
  const market = marketplaces.find((m) => m.name === MARKET)!;
  if (market.source !== 'directory') throw new Error(`${MARKET} is a folder marketplace`);
  scratchMarketplace(market.path, { name: MARKET, plugins: market.plugins });
  cli.setState({ ...state, marketplaces });
}
const configHome = (maws: MawsLaunch) => join(maws.userData, 'claude-config');
// The stub's calls that changed something (no listing), each argv after the binary.
const mutations = (maws: BackendLaunch) => stubCalls(maws.cli).filter((argv) => argv[0] === 'plugin' && !argv.includes('list'));
// The stub's whole calls.log once no read is still landing in it (the same for half a second).
async function settledLog(maws: BackendLaunch): Promise<string> {
  const text = () => (existsSync(maws.cli.callsLog) ? readFileSync(maws.cli.callsLog, 'utf8') : '');
  let last = text();
  await expect
    .poll(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const now = text();
      const same = now === last;
      last = now;
      return same;
    }, { timeout: 15_000 })
    .toBe(true);
  return last;
}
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
// The overflow's items, the menu closed again by Escape (which closes only the menu: the widget stays).
async function rowActions(row: Locator): Promise<string[]> {
  await row.getByRole('button', { name: /^More actions for / }).click();
  const items = await row.page().getByRole('menuitem').allInnerTexts();
  await row.page().keyboard.press('Escape');
  await expect(row.page().getByRole('menuitem')).toHaveCount(0);
  await expect(row).toBeVisible();
  return items;
}
// P2-B M4: a row's click opens its detail in place of the list (Back returns to it); the detail's switch, Update and
// overflow (Uninstall…) act at the chosen scope chip's scope; a change's line sits under the chips, per scope.
const detailOf = (w: Locator) => w.locator('[data-plugin-detail]');
async function openDetail(w: Locator, id: string, scope = 'user'): Promise<Locator> {
  await installedRow(w, id, scope).click();
  await expect(detailOf(w)).toHaveAttribute('data-plugin-detail', id);
  return detailOf(w);
}
const opLineOf = (detail: Locator, scope = 'user') => detail.locator(`[data-plugin-op="${scope}"]`).getByRole('status');
const enableSwitch = (detail: Locator) => detail.getByRole('switch', { name: 'Enable plugin' });
async function detailUninstall(detail: Locator): Promise<void> {
  await detail.getByRole('button', { name: /^More actions for / }).click();
  await detail.page().getByRole('menuitem', { name: 'Uninstall…', exact: true }).click();
}
const sheetOf = (page: Page, action: string) => page.locator(`[data-plugins-sheet="${action}"]`);
// board 523: the window's colour at a point, from a one-pixel screenshot decoded in the page.
async function pixelAt(page: Page, point: { x: number; y: number }): Promise<number[]> {
  const shot = await page.screenshot({ clip: { ...point, width: 1, height: 1 } });
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, shot.toString('base64'));
}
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
// so the cases through Discover run there (`appBackend`, `openSessionPlugins`); the harness page has no main area. The
// Add menu's two marketplace dialogs are sheets beside the frame under which E8's confirm sheet stacks. UX wave U7b (O-40):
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
const detailOfCard = (w: Locator) => w.locator('[data-catalog-detail]');
// A card's detail, by keyboard (its whole-card target, then Enter; + keeps its own click).
async function openCard(w: Locator, id: string): Promise<Locator> {
  await cardOf(w, id).locator('[data-card-open]').focus();
  await w.page().keyboard.press('Enter');
  await expect(detailOfCard(w)).toBeVisible();
  return detailOfCard(w);
}
// An install whose card the next read no longer lists keeps its result at Discover's head.
const discoverResult = (w: Locator, name: string) => lineOf(w.locator('[data-catalog-result]').filter({ hasText: name }));
async function openAdd(w: Locator, item: 'Add marketplace' | 'Manage marketplaces'): Promise<Locator> {
  await w.getByRole('button', { name: 'Add', exact: true }).click();
  await w.page().getByRole('menuitem', { name: item, exact: true }).click();
  const dialog = w.page().locator(`[data-marketplaces-dialog="${item === 'Add marketplace' ? 'add' : 'manage'}"]`);
  await expect(dialog).toBeVisible();
  return dialog;
}
const marketplaceRow = (dialog: Locator, name: string) => dialog.locator(`[data-marketplace-row="${name}"]`);
async function marketplaceAction(row: Locator, item: 'Check for updates' | 'Remove…'): Promise<void> {
  await row.getByRole('button', { name: /^More actions for / }).click();
  await row.page().getByRole('menuitem', { name: item, exact: true }).click();
}

test.describe('interactive', () => {
  test('every name opens a widget from the palette, none listed as unavailable', async ({ backend }) => {
    const { page } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    await inProject(backend); // E8: /plugins reads the CLI stub in the session's directory
    const message = page.getByRole('textbox', { name: 'Message' });
    await expect(message).toBeVisible();
    const commands = page.getByRole('listbox', { name: 'Commands' });
    const chosen = commands.locator('[role="option"][aria-selected="true"]');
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
      // W3 (C6, charter §5.4 as amended 2026-10-01): a floating dialog centred over the window, never in the composer's box
      const dialog = page.locator(`[data-widget-dialog="${name}"]`);
      await expect(dialog.locator(`[data-widget="${name}"]`)).toBeVisible();
      await expect(page.locator('[data-composer]').locator('[data-widget]')).toHaveCount(0);
      await expect(widget(page, name).locator('footer')).toHaveCount(0); // E11 §2.2: no provenance foot
      if (name === NAMES.find((n) => !['model', 'effort', 'fast', 'rename'].includes(n))) {
        const box = await dialog.boundingBox();
        const view = page.viewportSize() ?? (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
        expect(Math.abs(box!.x + box!.width / 2 - view.width / 2)).toBeLessThanOrEqual(2); // centred
        expect(Math.abs(box!.y + box!.height / 2 - view.height / 2)).toBeLessThanOrEqual(2);
      }
      await page.keyboard.press('Escape'); // the frame took focus when it opened
      await expect(widget(page, name)).toBeHidden();
      await expect(message).toBeFocused(); // the keyboard back in the composer
    }
    expect(backend.consoleErrors()).toEqual([]);
  });

  test('reads render their fixtures and issue their intended payloads', async ({ backend }) => {
    const { page } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();

    await pick(page, 'status'); // pass2/auto-routed seq 145
    const status = widget(page, 'status');
    await expect(valueOf(status.getByRole('region', { name: 'Session' }), 'Anthropic base URL')).toHaveText('http://127.0.0.1:8641');
    await expect(valueOf(status.getByRole('region', { name: 'Environment' }), 'Auto mode server')).toHaveText('Enabled');

    await pick(page, 'context'); // reads.jsonl seq 57
    const context = widget(page, 'context');
    await expect(context).toContainText('30,433 of 200,000 · 15% · autocompact at 167,000');
    await expect(context.getByRole('table', { name: 'Context categories' }).getByRole('row')).toHaveCount(6);
    await expect(context.getByRole('table', { name: 'Context categories' }).getByRole('row').last()).toContainText('Free space');

    await pick(page, 'hooks'); // pass2/hooks.jsonl seq 46
    const hooks = widget(page, 'hooks');
    await expect(hooks.getByRole('list', { name: 'PostToolUse hooks' }).getByRole('listitem')).toHaveCount(1);
    // N184: the hook's source in the permission rules' one word; the engine's label is gone
    await expect(hooks.getByRole('list', { name: 'PostToolUse hooks' }).locator('[data-rule-source]')).toHaveText(['startup']);
    await expect(hooks).not.toContainText('--settings option');
    await expect(hooks).toContainText('echo MAWS_POSTHOOK');

    await pick(page, 'memory'); // reads.jsonl seq 69
    const memory = widget(page, 'memory');
    const files = memory.getByRole('list', { name: 'Memory files' }).getByRole('listitem');
    await expect(files).toHaveCount(2);
    await expect(files.nth(0)).toContainText('User instructions');
    // the word cut (P624): Reveal is drawn while its row is pointed at or holds focus (Playwright's visible ignores opacity)
    const reveal = files.nth(0).getByRole('button', { name: 'Reveal' });
    await atRest(page, memory);
    await expect(reveal).toHaveCSS('opacity', '0');
    await files.nth(0).hover();
    await expect(reveal).toHaveCSS('opacity', '1');
    await expect(files.nth(1)).toContainText('Project instructions');
    await expect(files.nth(1)).toContainText('not created'); // the word cut (P623)

    await pick(page, 'sandbox'); // reads.jsonl seq 75
    await expect(widget(page, 'sandbox')).toContainText('Sandbox off'); // E11 §2.2: the first read in words

    await pick(page, 'diff'); // reads.jsonl seq 81
    await expectDiffLine(widget(page, 'diff'));

    await pick(page, 'mcp'); // pass2/real-settings.jsonl seq 63
    // UX wave U11a (§C, A3): Connectors, "MCP servers" muted beside it; one line per connector (name, status in words,
    // tool count), the transport only once a row is opened. The word cut (N148): what a switch reaches, and where the
    // engine records it, is each switch row's note, its description at rest, drawn nowhere until pointed at or focused
    const mcp = widget(page, 'mcp');
    await expect(mcp.locator('header h3')).toHaveText('Connectors');
    await expect(mcp.locator('[data-widget-subtitle]')).toHaveText('MCP servers');
    await expect(mcp.locator('[data-widget-note]')).toHaveCount(0);
    const list = mcp.getByRole('list', { name: 'Connectors' });
    const servers = list.getByRole('listitem');
    await expect(servers).toHaveCount(3);
    await expect(servers.nth(0).locator('[data-connector-state]')).toHaveText('Connected · 6 tools');
    for (let i = 0; i < 3; i++) {
      await expect(servers.nth(i).locator('[data-connector-state]')).toContainText('Connected');
      await expect(servers.nth(i)).toHaveAccessibleDescription(REACH);
    }
    await expect(list).not.toContainText('stdio ·');
    await expect(list).not.toContainText('~/.claude.json', { useInnerText: true }); // drawn nowhere at rest
    await servers.nth(0).locator('button[aria-expanded]').focus(); // a switch row's note opens on focus inside it
    await expect(servers.nth(0).locator('[data-row-note]')).toHaveText(REACH);
    await expect(servers.nth(0).locator('[data-row-note]')).toBeVisible();
    await servers.nth(0).locator('button[aria-expanded]').click();
    await expect(servers.nth(0)).toContainText('stdio · …/ptc-launch');
    await servers.nth(2).locator('button[aria-expanded]').click();
    await expect(servers.nth(2)).toContainText('http · https://developers.openai.com/mcp');
    await expect(servers.nth(2).getByRole('button', { name: 'Reconnect' })).toBeVisible(); // a connected row's, in its opened part

    await inProject(backend); // E8: the frame follows `plugins.list`, the CLI stub's, run in the session's directory
    await pick(page, 'plugins'); // pass2/real-settings.jsonl seq 15, from the status
    // P2-B M3: the loaded line counts them; its count shows them (Filter › Loaded in this session; "Show" until UX wave U11c)
    await widget(page, 'plugins').getByRole('button', { name: '11 plugins loaded in this session' }).click();
    await expect(widget(page, 'plugins').getByRole('list', { name: 'Loaded plugins' }).getByRole('listitem')).toHaveCount(11);
    await widget(page, 'plugins').getByRole('button', { name: 'Filter' }).click();
    await page.getByRole('menuitemradio', { name: 'All plugins' }).click();

    await pick(page, 'permissions'); // pass2/grant-askrule-start.jsonl seq 65
    const permissions = widget(page, 'permissions');
    await expect(permissions.getByRole('list', { name: 'Allow rules' })).toContainText('Bash(git log --oneline)');
    // the word cut (P586): a rule's source in one word; a session grant is "session", a --settings rule "startup"
    await expect(permissions.getByRole('list', { name: 'Allow rules' }).locator('[data-rule-source]')).toHaveText(['session']);
    await expect(permissions.getByRole('list', { name: 'Ask rules' }).locator('[data-rule-source]')).toHaveText(['startup']);
    await expect(permissions).not.toContainText(/this session · grant|startup settings/);

    await pick(page, 'usage'); // reads.jsonl seq 54; no ClaudeUsage data under the e2e launch
    const usage = widget(page, 'usage');
    await expectUsageRead(usage, '$0.0208');
    await expect(usage).toContainText('ClaudeUsage is not installed or has no data');
    await usage.locator('details > summary').click(); // P597: the session's times and lines behind Details
    await expect(valueOf(usage, 'API time')).toHaveText(/\d s$/);
    await expect(valueOf(usage, 'Lines')).toHaveText(/^\+[\d,]+ −[\d,]+$/);

    await pick(page, 'config'); // pass2/dialogs.jsonl seq 58
    await expect(widget(page, 'config')).toContainText('dialogExpiry');

    const log = await calls(backend);
    expect(log).toContainEqual({ subtype: 'get_context_usage', input: { appSessionId: READY, detail: 'full' } });
    expect(log).toContainEqual({ subtype: 'list_permission_rules', input: { appSessionId: READY } });
    expect(log.filter((c) => c.subtype === 'get_status')).toHaveLength(1); // fresh for 10 s: one read, however often shown
    expect(backend.consoleErrors()).toEqual([]);
  });

  test('export offers the engine’s filename and Save as… writes its text', async ({ backend }) => {
    const { page, app } = backend;
    const dir = mkdtempSync(join(tmpdir(), 'maws-c11-export-'));
    try {
      const target = join(dir, 'export.txt');
      await app.evaluate(({ dialog }, path) => {
        dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as typeof dialog.showSaveDialog;
      }, target);
      await openPage(page, { appSessionId: READY, mode: 'interactive' });
      await pick(page, 'export'); // reads.jsonl seq 84
      const exported = widget(page, 'export');
      await expect(exported).toContainText('2026-09-28-022217-reply-with-exactly-ok.txt');
      await exported.getByRole('button', { name: 'Save as…' }).click();
      // the word cut (P640): Copy's live region is mounted empty beside it, so the saved line is the status that names it
      await expect(exported.getByRole('status').filter({ hasText: 'Saved to' })).toHaveText(`Saved to ${target}`);
      const text = readFileSync(target, 'utf8');
      expect(text.split('\n').find((l) => l.trim() !== '')).toBe('❯ Reply with exactly OK');
      expect(text).toBe('\n❯ Reply with exactly OK\n\n  Thought for 1s (ctrl+o to expand)\n\n⏺ OK'); // the engine's text, as written
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // The word cut (P650; Acceptance 4, the reason on a greyed control revealed with the keyboard alone): with file
  // checkpointing off, Files and Both are drawn aria-disabled and stay in the Tab order, each with the reason as its tip
  // on focus and as its description at rest; no sentence under the segment, and no press chooses them. The backend's
  // status seam stages the session without checkpointing.
  test('rewind without file checkpointing: Files and Both greyed, reached by Tab, their reason on focus; a press chooses nothing', async ({ backend }) => {
    const { page, app } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    await app.evaluate((_, id) => void (globalThis as unknown as BackendGlobal).__maws_widget_backend.emitStatus(id as never, { fileCheckpointing: false }), READY);
    await pick(page, 'rewind');
    const rewind = widget(page, 'rewind');
    const what = rewind.getByRole('radiogroup', { name: 'What to rewind' });
    const conversation = what.getByRole('radio', { name: 'Conversation' });
    const files = what.getByRole('radio', { name: 'Files' });
    const both = what.getByRole('radio', { name: 'Both' });
    const REASON = 'File checkpointing is off for this session, so its files cannot be rewound';
    await expect(conversation).toHaveAttribute('aria-checked', 'true');
    await expect(conversation).not.toHaveAttribute('aria-disabled', 'true');
    await expect(rewind).not.toContainText(REASON, { useInnerText: true }); // no sentence under the segment
    for (const option of [files, both]) {
      await expect(option).toHaveAttribute('aria-disabled', 'true');
      await expect(option).not.toHaveAttribute('disabled'); // greyed, not natively disabled: it keeps the keyboard
      await expect(option).toHaveAccessibleDescription(REASON);
    }
    const tip = page.getByRole('tooltip').last(); // the one just opened, while the one before may still be leaving
    await conversation.focus();
    await page.keyboard.press('Tab');
    await expect(files).toBeFocused();
    await expect(tip).toHaveText(REASON); // at once on keyboard focus
    await page.keyboard.press('Tab');
    await expect(both).toBeFocused();
    await expect(tip).toHaveText(REASON);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await files.click({ force: true }); // a pointer press too (force: Playwright waits for an aria-disabled control to be enabled)
    await expect(conversation).toHaveAttribute('aria-checked', 'true');
    await expect(what.getByRole('radio', { checked: true })).toHaveCount(1);
    expect(backend.consoleErrors()).toEqual([]);
  });

  test('agents and skills list the catalogue and insert at the caret', async ({ backend }) => {
    const { page } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    const message = page.getByRole('textbox', { name: 'Message' });
    await expect(message).toBeVisible();

    await pick(page, 'agents'); // pass2/auto-routed.jsonl seq 4
    const agents = widget(page, 'agents').getByRole('list', { name: 'Agents' }).getByRole('listitem');
    await expect(agents).toHaveCount(5);
    const mention = agents.filter({ hasText: 'Explore' }).getByRole('button', { name: 'Mention' });
    await atRest(page, widget(page, 'agents'));
    await expect(mention).toHaveCSS('opacity', '0'); // the word cut (P628): drawn while its row is pointed at or focused
    await mention.click(); // the click points at the row first
    await expect(widget(page, 'agents')).toBeHidden();
    await expect(message).toContainText('@agent-Explore');

    await pick(page, 'skills'); // an empty get_skills_dialog (reads.jsonl seq 72): the catalogue's skills (seq 9), in one list
    const skills = widget(page, 'skills').getByRole('list', { name: 'Skills' }).getByRole('listitem');
    await expect(skills).toHaveCount(18);
    await widget(page, 'skills').locator('[data-skill-row="deep-research"]').getByRole('button', { name: 'Use in chat' }).click(); // P2-B M6
    await expect(widget(page, 'skills')).toBeHidden();
    await expect(message).toContainText('/deep-research');
    expect(backend.consoleErrors()).toEqual([]);
  });

  // ---- M3: the mutating half ----------------------------------------------------------------------------------------

  // W3 (C4, charter §5.4 as amended 2026-10-01 and by the UX wave's U4, l3-input-14): the chip reads the model's display
  // name and the effort in words, with the effort get_settings applied (pass2/dialogs seq 58: high), its tooltip the whole
  // display name and the alias, and opens Codex's selector above itself: the effort view first, then the model list
  test('the model chip says Sonnet 5 High and opens the selector: effort first, the list with no Default row, a pick applies at once, fast after its warning', async ({ backend }) => {
    const { page } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    const chip = page.getByRole('button', { name: /^Model / });
    await expect(chip).toHaveAttribute('aria-label', 'Model Sonnet 5 High'); // named from the route's catalogue (`engine.models`)
    await expect(chip).toHaveAccessibleDescription('Sonnet 5 · sonnet'); // its tip (board ticket 815)
    await chip.click();
    const menu = page.getByRole('dialog', { name: 'Model and effort' });
    const selector = menu.locator('[data-model-selector]');
    await expect(selector).toHaveAttribute('data-model-selector', 'effort');
    await expect(selector.locator('[data-effort-title]')).toHaveText('High');
    const box = await menu.boundingBox();
    expect(box?.width).toBe(254); // Codex's menu
    const chipBox = await chip.boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(chipBox!.y); // anchored above the chip

    await selector.getByRole('button', { name: 'Sonnet 5 · Select model' }).click();
    await expect(selector).toHaveAttribute('data-model-selector', 'model');
    const list = selector.getByRole('menu', { name: 'Models' });
    await expect(list.getByRole('group', { name: 'Claude models' }).getByRole('menuitemradio')).toHaveCount(4); // pass2/auto-routed seq 143, `default` drawn as no row (the owner's observation set 4)
    await expect(list.getByRole('group', { name: 'Gateway models' }).getByRole('menuitemradio')).toHaveCount(7);
    await expect(list.getByRole('menuitemradio', { name: /^Default/ })).toHaveCount(0);
    await expect(list.getByRole('menuitemradio', { name: /^Sonnet 5/ })).toHaveAttribute('aria-checked', 'true');
    await expect(list.getByRole('menuitemradio', { name: /^Haiku/ })).toContainText('Cannot hold auto mode');
    await expect(list.getByRole('menuitemradio', { name: /^astra/ })).toContainText('From gateway');
    await expect(menu).not.toContainText(/Default model|Default \(recommended\)|Engine default/);

    await list.getByRole('menuitemradio', { name: /^Opus/ }).click(); // applies at once and returns to the effort view
    await expect(selector).toHaveAttribute('data-model-selector', 'effort');
    await expect.poll(async () => (await calls(backend)).filter((c) => c.subtype === 'set_model')).toEqual([{ subtype: 'set_model', input: { appSessionId: READY, model: 'opus' } }]);
    // P2-F wave S (S-chip; the sitting's A1.6): the chip names the model asked for at once, marked as the list marks its
    // checked row, while the engine's last init frame still names Sonnet
    await expect(chip).toHaveAttribute('aria-label', 'Model Opus 5.5 High, setting…');
    // the word cut (P549): in the list the checked row says the change is on its way with a quiet spinner in its check's
    // place, named "setting…", and no word; the menu closed and opened again comes back to the effort view
    await selector.getByRole('button', { name: /Select model$/ }).click();
    const asked = list.getByRole('menuitemradio', { name: /^Opus/ });
    await expect(asked).toHaveAttribute('aria-checked', 'true');
    await expect(asked.getByRole('progressbar', { name: 'setting…', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await chip.click();
    await expect(selector).toHaveAttribute('data-model-selector', 'effort');
    // UX wave U4a (decision 20): no lightning; fast mode is a row with its switch and a muted line, where the model offers it
    const fastRow = selector.locator('[data-fast-row]');
    await expect(fastRow).toContainText('Fast mode');
    const fast = fastRow.getByRole('switch', { name: 'Fast mode' });
    await expect(fast).toBeEnabled(); // opus has fast mode
    await fast.click();
    await expect(selector).toContainText('Fast mode disables the auto-mode server lane: reviews then run locally on Sonnet 5 and count against usage');
    expect((await calls(backend)).filter((c) => c.subtype === 'apply_flag_settings')).toEqual([]); // nothing before the answer
    await selector.getByRole('button', { name: 'Turn on fast mode' }).click();
    await expect.poll(async () => (await calls(backend)).filter((c) => c.subtype === 'apply_flag_settings')).toEqual([{ subtype: 'apply_flag_settings', input: { appSessionId: READY, settings: { fastMode: true } } }]);

    await expect(selector.locator('[data-effort-title]')).toHaveText('High'); // get_settings read again after the model changed
    // P3-F (tracker row 201): the selector holds every control while a write is in flight, the slider too (aria-disabled,
    // and a key on it then moves nothing); the fast-mode answer reaches the page after the backend records the request,
    // so the arrow waits for the selector to take input again
    const effort = selector.getByRole('slider', { name: 'Effort' });
    await expect(effort).toBeEnabled();
    await effort.press('ArrowRight'); // the slider writes the effort for this session
    await expect.poll(async () => (await commandsOf(backend)).filter((c) => c.command === 'session.setEffort').map((c) => c.input)).toEqual([{ appSessionId: READY, effort: 'xhigh' }]);

    await selector.getByRole('button', { name: /Select model$/ }).click();
    await list.getByRole('menuitemradio', { name: /^astra/ }).click(); // the session is in auto
    await expect(selector.getByRole('note')).toContainText(/Auto-mode reviews run locally and count against \S[^.]*\./); // the word cut (P534): one sentence, with whose account
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeFocused(); // the keyboard goes back to the editor
    const log = await calls(backend);
    expect(log.filter((c) => c.subtype === 'list_models')).toHaveLength(1);
    expect(backend.consoleErrors()).toEqual([]);
  });

  // The architect's correction (2026-09-29): a typed argument that resolves applies at Enter through the widget's own
  // control, the outcome a toast in its words; one that does not, or whose widget asks first, opens the widget with it.
  test('arguments: a resolved /model, /fast off, /effort and /permissions apply at Enter; the rest open their widget with the argument', async ({ backend }) => {
    const { page } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
    const inputsOf = async (command: string) => (await commandsOf(backend)).filter((c) => c.command === command).map((c) => c.input);
    const noWidget = () => expect(page.locator('[data-widget]')).toHaveCount(0);
    // Toasts by exact text: Radix's transient live-region announcement reads `Notification <text>` and would match too.
    // The word cut (P558): a toast says the name and the new value, with no "set · the next init frame confirms it".

    await typeCommand(page, '/model opus');
    await expect(page.getByText('Model · Opus 5.5 (1M context)', { exact: true })).toBeVisible();
    await noWidget();
    expect(await inputsOf('session.setModel')).toEqual([{ appSessionId: READY, model: 'opus' }]);

    await typeCommand(page, '/fast off');
    await expect(page.getByText('Fast mode · off', { exact: true })).toBeVisible();
    await noWidget();
    expect(await inputsOf('session.applyFlagSettings')).toEqual([{ appSessionId: READY, settings: { fastMode: false } }]);

    await typeCommand(page, '/fast on'); // its lane warning is the confirmation, so the widget opens with it
    await expect(widget(page, 'fast')).toContainText('Fast mode disables the auto-mode server lane');
    await page.keyboard.press('Escape');

    await typeCommand(page, '/effort high');
    await expect(page.getByText('Effort · high', { exact: true })).toBeVisible();
    await expect(page.getByText(/the next init frame confirms it/)).toHaveCount(0);
    await noWidget();
    expect(await inputsOf('session.setEffort')).toEqual([{ appSessionId: READY, effort: 'high' }]);

    await typeCommand(page, '/effort extreme'); // no such level
    await expect(widget(page, 'effort')).toBeVisible();
    await page.keyboard.press('Escape');

    await typeCommand(page, '/model claude/astra'); // a gateway model in auto: the local-lane note first, proposed, not applied
    const model = widget(page, 'model');
    await expect(model.getByRole('menuitemradio', { name: /^astra/ })).toHaveAttribute('data-proposed', 'true');
    await expect(model.getByRole('note')).toContainText('Auto-mode reviews run locally and count against'); // the word cut (P534)
    await page.keyboard.press('Escape');
    expect(await inputsOf('session.setModel')).toHaveLength(1);

    await typeCommand(page, '/permissions acceptEdits');
    await expect(page.getByText('Permission mode · Accept edits', { exact: true })).toBeVisible();
    await noWidget();
    expect(await inputsOf('session.setPermissionMode')).toEqual([{ appSessionId: READY, mode: 'acceptEdits' }]);

    await typeCommand(page, '/permissions bypassPermissions'); // asks first, as the chip does
    await expect(widget(page, 'permissions').getByRole('status').first()).toHaveText('Bypass permissions asks first · choose it below');
    await page.keyboard.press('Escape');
    expect(await inputsOf('session.setPermissionMode')).toHaveLength(1);

    await typeCommand(page, '/compact focus on tests');
    const compact = widget(page, 'compact');
    await expect(compact.getByRole('textbox', { name: 'Instructions' })).toHaveValue('focus on tests');
    await expect(compact.getByText('Instructions', { exact: true })).toHaveCount(0); // the word cut (P629): the field's name, not drawn
    await compact.getByRole('button', { name: 'Compact', exact: true }).click(); // the word cut (P631)
    await expect(compact).toBeHidden(); // closes on send
    expect((await commandsOf(backend)).filter((c) => c.command === 'session.send')).toEqual([{ command: 'session.send', input: { appSessionId: READY, content: '/compact focus on tests' } }]);

    await typeCommand(page, '/rename New title');
    // the word cut (P637): a rename that took closes the dialog, with no "Renamed ·" line; the title shows where the
    // session is named
    await expect.poll(async () => (await commandsOf(backend)).filter((c) => c.command === 'session.rename')).toEqual([{ command: 'session.rename', input: { appSessionId: READY, title: 'New title' } }]); // C10's
    await expect(widget(page, 'rename')).toHaveCount(0);
    await expect(page.getByText(/^Renamed · /)).toHaveCount(0);
    expect(backend.consoleErrors()).toEqual([]);
  });

  test('permissions mode refusal: haiku, then auto, reads the refusal with the mode still default and the composer’s notice', async ({ backend }) => {
    const { page } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    await pick(page, 'permissions');
    const permissions = widget(page, 'permissions');
    const segment = permissions.getByRole('menu', { name: 'Permission mode' });
    await segment.getByRole('menuitemradio', { name: /^Manual/ }).click();
    await expect(segment.getByRole('menuitemradio', { checked: true })).toContainText('Manual');
    // the modal dialog closes and hands the keyboard back to the editor before the chip opens, as in the app, where the
    // chip and the palette are out of reach until then (a menu opened while the editor's focus is still on its way
    // would see that focus land outside it and close)
    await page.keyboard.press('Escape');
    await expect(permissions).toBeHidden();
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeFocused();

    await pick(page, 'model'); // W3: the selector in the model chip's menu, on its model view
    await widget(page, 'model').getByRole('menuitemradio', { name: /^Haiku/ }).click();
    await expect(widget(page, 'model').getByRole('button', { name: 'Haiku · Select model' })).toBeVisible(); // applied, back on the effort view

    await pick(page, 'permissions');
    // W3 (C5): Haiku's live row omits supportsAutoMode (reads.jsonl seq 3), which the gate reads as no auto: the item says why
    const auto = widget(page, 'permissions').getByRole('menuitemradio', { name: /^Auto/ });
    await expect(auto).toBeDisabled();
    await expect(auto).toContainText('This model does not support auto mode');
    // the engine's own refusal, asked for directly (seq 156, as C3 maps it): the mode stays, and the composer says so in
    // Claude Desktop's words
    await page.evaluate((id) => (window as unknown as WidgetsWindow).__maws_widgets.control('setPermissionMode', { appSessionId: id, mode: 'auto' }), READY);
    await expect(widget(page, 'permissions').getByRole('menuitemradio', { checked: true })).toContainText('Manual');
    await page.keyboard.press('Escape'); // the widget's dialog is modal: the composer under it is out of reach until it closes
    await expect(page.getByRole('note', { name: 'Permission mode notice' })).toContainText("Auto mode isn't available for this session. Using Manual instead.");
    const log = await calls(backend);
    expect(log.filter((c) => c.subtype === 'set_permission_mode').map((c) => c.input)).toEqual([
      { appSessionId: READY, mode: 'default' },
      { appSessionId: READY, mode: 'auto' },
    ]);
    expect(log).toContainEqual({ subtype: 'list_permission_rules', input: { appSessionId: READY } });
  });

  test('mcp reconnect and plugins reload run as operations', async ({ backend }) => {
    const { page } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    await holdOperations(backend, true);

    await inProject(backend);
    await pick(page, 'plugins');
    // E8: Reload plugins (E11 §2.2), its line beside the button (the widget's rows carry status lines of their own)
    const reloadMods = widget(page, 'plugins').getByRole('button', { name: 'Reload plugins' });
    const reloadLine = reloadMods.locator('xpath=following-sibling::*[@role="status"]');
    await reloadMods.click();
    await expect(reloadLine).toHaveText('Working…');
    await expect.poll(() => settleOperations(backend)).toBe(1);
    await expect(reloadLine).toHaveText('Reloaded'); // the word cut (P672): the receipt, with errors counted only when there are some
    await widget(page, 'plugins').getByRole('button', { name: 'Reload skills' }).click(); // E8: reload_skills (pass3/e8-plugins-reload seq 34)
    await expect(reloadLine).toHaveText('Working…'); // the second operation's own line, before its receipt reads as the first's
    await expect.poll(() => settleOperations(backend)).toBe(1);
    await expect(reloadLine).toHaveText('Reloaded');

    await pick(page, 'mcp');
    const docs = widget(page, 'mcp').getByRole('listitem').filter({ hasText: 'openaiDeveloperDocs' });
    await docs.locator('button[aria-expanded]').click(); // U11a: a connected row's Reconnect is in its opened part
    const reconnect = docs.getByRole('button', { name: /^Reconnect/ });
    await reconnect.click();
    // the word cut (P569): Reconnect keeps its word, busy, with a quiet spinner beside it; no line under the row
    await expect(reconnect).toHaveAttribute('aria-busy', 'true');
    await expect(docs.getByRole('progressbar', { name: 'Working…' })).toHaveCount(1);
    await expect(docs.getByRole('status')).toHaveCount(0);
    const before = (await calls(backend)).filter((c) => c.subtype === 'mcp_status').length;
    await expect.poll(() => settleOperations(backend)).toBe(1);
    // P570: a confirmed success draws no line
    await expect(reconnect).not.toHaveAttribute('aria-busy', 'true');
    await expect(docs.getByRole('progressbar')).toHaveCount(0);
    await expect(docs.getByRole('status')).toHaveCount(0);
    await expect(docs).not.toContainText('Reconnected');
    await expect.poll(async () => (await calls(backend)).filter((c) => c.subtype === 'mcp_status').length).toBe(before + 1); // read again on completion
    expect((await calls(backend)).find((c) => c.subtype === 'mcp_reconnect')?.input).toEqual({ appSessionId: READY, serverName: 'openaiDeveloperDocs' });
  });

  test('mcp toggle: its reach said once in the head; it reads its state back after either outcome', async ({ backend }) => { // the word cut (N148): the reach is each switch row's note now
    const { page, app } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    await pick(page, 'mcp');
    const row = (name: string) => widget(page, 'mcp').getByRole('listitem').filter({ hasText: name });
    const docs = row('openaiDeveloperDocs');
    const mcpReads = async () => (await calls(backend)).filter((c) => c.subtype === 'mcp_status').length;

    // Toggle off: what the switch reaches is the row's note (the word cut, N148: no longer once in the head), one read
    // after the outcome, the switch from that read
    await expect(widget(page, 'mcp').locator('[data-widget-note]')).toHaveCount(0);
    await expect(docs).toHaveAccessibleDescription(REACH);
    await expect(docs).not.toContainText('~/.claude.json', { useInnerText: true });
    await holdOperations(backend, true);
    await docs.getByRole('switch').click();
    // the word cut (P569): the switch is busy, its spinner over the knob; no line under the row while it works
    await expect(docs.getByRole('switch')).toHaveAttribute('aria-busy', 'true');
    await expect(docs.getByRole('progressbar', { name: 'Working…' })).toHaveCount(1);
    await expect(docs.getByRole('status')).toHaveCount(0);
    const before = await mcpReads();
    await expect.poll(() => settleOperations(backend)).toBe(1);
    await expect(docs.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    await expect(docs.getByRole('status')).toHaveCount(0); // P570: a confirmed success draws no line
    await expect.poll(mcpReads).toBe(before + 1);
    expect((await calls(backend)).find((c) => c.subtype === 'mcp_toggle')?.input).toEqual({ appSessionId: READY, serverName: 'openaiDeveloperDocs', enabled: false });
    await holdOperations(backend, false);

    // a refusal before the write: the switch where the read puts it, with the error's words
    const ptc = row('plugin:ptc:ptc');
    await app.evaluate(() => (globalThis as unknown as BackendGlobal).__maws_widget_backend.scriptOutcome('session.mcpToggle', () => ({ ok: false, error: { code: 'engine_error', message: 'Server not found: x', engineCode: null } })));
    await ptc.getByRole('switch').click();
    await expect(ptc.getByRole('status')).toHaveText('Server not found: x · engine_error');
    await expect(ptc.getByRole('switch')).toHaveAttribute('aria-checked', 'true');

    // an enable that persisted and did not connect (mcp-toggle-connect-failed.json): on, not connected
    const failed = JSON.parse(readFileSync(join(REPO_ROOT, 'test/fixtures/widgets/mcp-toggle-connect-failed.json'), 'utf8')) as { operation: unknown; mcp_status: unknown };
    await app.evaluate((_, f) => {
      const backend = (globalThis as unknown as BackendGlobal).__maws_widget_backend;
      backend.scriptOutcome('session.mcpToggle', () => {
        backend.script('session.mcpStatus', () => f.mcp_status);
        return f.operation as never;
      });
    }, failed);
    await docs.getByRole('switch').click(); // off → on
    await expect(docs.getByRole('status')).toHaveText('On · not connected · Connection failed');
    await expect(docs.getByRole('switch')).toHaveAttribute('aria-checked', 'true');

    // the read-back rejects: Unconfirmed with the outcome's words, and Read again reads once more
    const advisor = row('plugin:chatgpt-advisor:advisor');
    await app.evaluate(() => {
      const backend = (globalThis as unknown as BackendGlobal).__maws_widget_backend;
      backend.scriptOutcome('session.mcpToggle', () => {
        backend.script('session.mcpStatus', () => {
          throw new Error('mcp_status unanswered after 8 s');
        });
        return { ok: true, value: null };
      });
    });
    await advisor.getByRole('switch').click();
    await expect(advisor.getByRole('status')).toHaveText('Unconfirmed · Done');
    await expect(advisor.getByRole('switch')).toHaveAttribute('data-state', 'unconfirmed');
    const reads = await mcpReads();
    await advisor.getByRole('button', { name: 'Read again' }).click();
    await expect.poll(mcpReads).toBe(reads + 1);
  });

  // P2-D (the P2 spec, child P2-D, G1, G4, G5): `/resume` is the resume chooser in X19's library box, over this session's
  // project; previewing reads the transcript only (none for these stub sessions), and opening starts nothing
  test('resume opens the chooser over the project’s other sessions, and opening one starts nothing', async ({ backend }) => {
    const { page } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    await typeCommand(page, '/resume ');
    const dialog = page.locator('[data-widget-dialog="resume"]');
    await expect(dialog).toHaveAttribute('data-widget-size', 'library');
    const rows = widget(page, 'resume').getByRole('option');
    await expect(rows).toHaveCount(2); // nine-sessions' proj-claude-usage-menubar, without this session
    await expect(rows.nth(0)).toContainText('Usage reset countdown');
    await expect(rows.nth(1)).toContainText('SDK wire inventory');
    await expect(widget(page, 'resume').getByTestId('resume-turns')).toHaveText('No messages yet.');
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(widget(page, 'resume').getByTestId('resume-preview')).toContainText('SDK wire inventory');
    await page.keyboard.press('Enter');
    await expect(widget(page, 'resume')).toBeHidden();
    const launches = (await commandsOf(backend)).filter((c) => /^session\.(start|launch|acquire|setVisible)$/.test(c.command));
    expect(launches, 'opening shows the transcript; the first Send continues the session').toEqual([]);
    expect(backend.consoleErrors()).toEqual([]);
  });

  // W2 (C3; §5.4 and §5.5 as amended 2026-10-01): the status line's ctx field is gone; the toolbar's context ring opens
  // the context window over the engine's full get_context_usage (reads.jsonl seq 57).
  test('the toolbar’s context ring opens the context window with the engine’s full reading', async ({ backend }) => {
    const { page } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    const ring = page.getByRole('toolbar', { name: 'Composer tools' }).getByRole('button', { name: /^Context window/ });
    await expect(ring).toBeVisible();
    await ring.click();
    const popover = page.getByRole('dialog', { name: 'Context window' });
    // the word cut (C46): one figures line; the share used and what is left wait on it, its tooltip and its description
    const figures = popover.getByText(/ of 200k · compacts at 167k$/);
    await expect(figures).toBeVisible();
    await expect(figures).toHaveAccessibleDescription(/^[\d.]+% used · \S+ until compaction$/);
    expect(await calls(backend)).toContainEqual({ subtype: 'get_context_usage', input: { appSessionId: READY, detail: 'full' } });
    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();
    expect(backend.consoleErrors()).toEqual([]);
  });

  // ---- M4: Session info and the route switch, beside the composer on the same page ------------------------------------
  // Session info is C11's panel tool rendered for the shown session; W2: its Route row carries the switch, which the
  // status line's usage popover footer carried before. The restart is C10's `session.start`, which the widget backend
  // answers in main: the process comes up ready on the route asked for, as C10's resume would launch it.

  test('Session info renders the six sections and derives the lane from the status and the model', async ({ backend }) => {
    const { page, app } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    const info = page.locator(`[data-session-info="${await addressed(page, READY)}"]`);
    // the word cut: the group of the context, usage and cost is Usage (T249), and only Permissions and Usage start open
    for (const title of ['Engine', 'Model', 'Gateway', 'Permissions', 'Usage', 'Hooks and MCP']) await expect(info.getByRole('region', { name: title })).toBeVisible();
    await unfoldInfoGroup(info, 'Gateway');
    await expect(valueOf(info, 'Route')).toHaveText('Gateway · http://127.0.0.1:8641Switch to Direct…Back to the machine’s own…'); // W2: with its switch; P5 O7 M9: and back; the word cut (T256): the route and its URL
    // the word cut (P176): no Context row; the composer's ring and its popover show the context
    await expect(info.locator('dt', { hasText: /^Context$/ })).toHaveCount(0);
    // the word cut (T254): the lane reads in a word, its sentence the value's tooltip and description
    const lane = valueOf(info, 'Auto-mode lane').locator('span[tabindex]');
    const SERVER = 'Server · reviews ride on the main request · no charge · model chosen server-side';
    await expect(lane, 'the scenario status on Sonnet, get_status reading Enabled (auto-routed seq 145)').toHaveText('Server');
    await expect(lane).toHaveAccessibleDescription(SERVER);

    await page.evaluate((id) => (window as unknown as WidgetsWindow).__maws_widgets.control('setModel', { appSessionId: id, model: 'claude/astra' }), READY);
    await expect(lane).toHaveAccessibleDescription('Local (expected) · a GPT route carries no Anthropic verdict');
    await expect(lane).toHaveText('Local');

    // C3's observation in the open turn (the unavailable-safeguard verdict or the billing notice)
    await app.evaluate((_, id) => {
      const b = (globalThis as unknown as BackendGlobal).__maws_widget_backend;
      const turn = b.emitTurnStarted(id as never);
      b.emitStatus(id as never, { gateway: { ...b.status(id as never).gateway, localLane: { observedInTurn: turn, at: new Date().toISOString() } } });
    }, READY);
    await expect(lane).toHaveAccessibleDescription(/^Local · Sonnet 5 through .+ · counted as usage · the engine's notice is in the transcript$/);
    await expect(lane).toHaveText('Local');

    // the next turn on Sonnet: C3 cleared the observation at its turn.started
    await app.evaluate((_, id) => void (globalThis as unknown as BackendGlobal).__maws_widget_backend.emitTurnStarted(id as never), READY);
    await page.evaluate((id) => (window as unknown as WidgetsWindow).__maws_widgets.control('setModel', { appSessionId: id, model: 'sonnet' }), READY);
    await expect(lane).toHaveAccessibleDescription(SERVER);
    await expect(lane).toHaveText('Server');
    expect(backend.consoleErrors()).toEqual([]);
  });

  const TWO_TASKS = [
    { taskId: 'task-1', taskType: 'local_agent', description: 'Sleep 120 s', ambient: false },
    { taskId: 'task-2', taskType: 'local_workflow', description: 'Index the repository', ambient: false },
  ];
  // The session on a gateway alias with two background tasks, as the switch case starts it.
  const onAstraWithWork = (maws: MawsLaunch) =>
    maws.app.evaluate(
      (_, [id, tasks]) => void (globalThis as unknown as BackendGlobal).__maws_widget_backend.emitStatus(id as never, { model: { requested: 'claude/astra', resolved: 'claude/astra' }, backgroundTasks: tasks as never }),
      [READY, TWO_TASKS] as const,
    );
  const LIFECYCLE = ['session.status', 'session.interrupt', 'session.stop', 'session.start', 'session.queue.list', 'session.queue.setPaused'];

  test('the switch names background work, requires a Claude model, then re-reads, stops and starts direct in order', async ({ backend }) => {
    const { page } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    await onAstraWithWork(backend);
    const info = page.locator(`[data-session-info="${await addressed(page, READY)}"]`);
    await unfoldInfoGroup(info, 'Gateway'); // the word cut: the Gateway group starts folded
    const route = valueOf(info, 'Route'); // W2: Session info's Route row
    await expect(route).toContainText('Gateway · http://127.0.0.1:8641'); // the word cut (T256): the route and its URL
    await route.getByRole('button', { name: 'Switch to Direct…' }).click();

    const sheet = page.getByRole('dialog', { name: 'Switch this session to Direct?' });
    const disclosure = sheet.getByRole('note'); // C10's BackgroundWorkDisclosure, in the archive dialog's words
    await expect(disclosure).toContainText('2 background tasks are still running and will be stopped');
    await expect(disclosure.getByRole('listitem')).toHaveText(['Sleep 120 s', 'Index the repository']);
    const confirm = sheet.getByRole('button', { name: 'Stop them and switch' });
    await expect(confirm, 'a Claude model first').toBeDisabled();
    await sheet.getByRole('radio', { name: /^Sonnet 5/ }).click();
    await expect(confirm).toBeEnabled();
    const before = (await commandsOf(backend)).length;
    await confirm.click();

    // C10's resume restarts the process on the direct route with the chosen model; the switch's notice follows
    await expect(page.getByText('Settings idle probe restarted direct · on Sonnet 5', { exact: true })).toBeVisible();
    const log = (await commandsOf(backend)).slice(before);
    expect(log.filter((c) => c.command === 'session.start').map((c) => c.input)).toEqual([{ appSessionId: READY, message: null, options: { gateway: 'direct', model: 'sonnet' } }]);
    const lifecycle = log.map((c) => c.command).filter((c) => LIFECYCLE.includes(c));
    expect(lifecycle, 'no turn was open: no interrupt').not.toContain('session.interrupt');
    const stop = lifecycle.indexOf('session.stop');
    expect(lifecycle.slice(stop - 1, stop + 2), 'the recheck, the stop, the restart, in one log').toEqual(['session.status', 'session.stop', 'session.start']);
    expect(lifecycle.filter((c) => c === 'session.stop' || c === 'session.start')).toEqual(['session.stop', 'session.start']);
    await expect(route.getByRole('button', { name: 'Switch to gateway…' })).toBeVisible();
    await expect(route).toHaveText(/^Direct(?: · |Switch)/); // the word cut (T256): the route and the login, no "engine's own login"
    await expect(route).not.toContainText("engine's own login");
    expect(backend.consoleErrors()).toEqual([]);
  });

  test('work that started after the confirm returns the switch to its sheet naming it, and nothing is stopped', async ({ backend }) => {
    const { page, app } = backend;
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    await onAstraWithWork(backend);
    await valueOf(await unfoldInfoGroup(page.locator(`[data-session-info="${await addressed(page, READY)}"]`), 'Gateway'), 'Route').getByRole('button', { name: 'Switch to Direct…' }).click(); // W2: Session info's
    const sheet = page.getByRole('dialog', { name: 'Switch this session to Direct?' });
    await sheet.getByRole('radio', { name: /^Sonnet 5/ }).click();
    // a third task between the confirm and the stop: it starts as the switch re-reads the status after the answer
    await app.evaluate(
      (_, [id, tasks]) => {
        const b = (globalThis as unknown as BackendGlobal).__maws_widget_backend;
        const off = b.script('session.status', () => {
          off();
          return b.emitStatus(id as never, { backgroundTasks: tasks as never });
        });
      },
      [READY, [...TWO_TASKS, { taskId: 'task-3', taskType: 'local_agent', description: 'A third agent', ambient: false }]] as const,
    );
    await sheet.getByRole('button', { name: 'Stop them and switch' }).click();
    const again = page.getByRole('dialog', { name: 'Switch this session to Direct?' });
    await expect(again.getByRole('note').getByRole('listitem')).toHaveText(['Sleep 120 s', 'Index the repository', 'A third agent']);
    await expect(again.getByRole('alert')).toHaveText('New background work started since you confirmed · check the list again');
    expect((await commandsOf(backend)).map((c) => c.command)).not.toContain('session.stop');
    await again.getByRole('button', { name: 'Cancel' }).click();
    await expect(again).toBeHidden();
    expect((await commandsOf(backend)).map((c) => c.command)).not.toContain('session.stop');
    expect((await commandsOf(backend)).map((c) => c.command)).not.toContain('session.start');
  });
});

test.describe('replay conformance', () => {
  test('auto-routed-controls: the driver issues the recorded frames and the widgets render the answers', async ({ replay }) => {
    const { page } = replay;
    const id = 'c11-widgets-controls';
    await openPage(page, null);
    await launchReady(page, id, CONTROLS);
    await page.evaluate((p) => (window as unknown as WidgetsWindow).__maws_widgets.show(p), { appSessionId: id, mode: 'passive' as const });
    const events = () => page.evaluate((sid) => (window as unknown as WidgetsWindow).__c11.batches.filter((b) => b.appSessionId === sid).flatMap((b) => b.events), id);
    const ended = async () => (await events()).filter((e) => e.kind === 'turn.ended').length;
    const read = (command: string, input: Record<string, unknown> = {}) => page.evaluate(([c, i]) => (window as unknown as WidgetsWindow).__maws_widgets.read(c, i), [command, { appSessionId: id, ...input }] as const);
    const control = (name: string, input: Record<string, unknown>) => page.evaluate(([n, i]) => (window as unknown as WidgetsWindow).__maws_widgets.control(n, i), [name, { appSessionId: id, ...input }] as const);

    // the three prompts, each after the previous turn ended, and the escalated Bash call allowed as recorded
    value(await invoke(page, 'session.send', { appSessionId: id, content: 'Use Bash to run exactly: git status --short. Then reply OK.' })); // seq 6
    await expect.poll(ended).toBe(1);
    value(await invoke(page, 'session.send', { appSessionId: id, content: 'Use Bash to run exactly: git log --oneline -1. Then reply OK.' })); // seq 44
    await expect.poll(async () => (await events()).some((e) => e.kind === 'permission.requested')).toBe(true); // seq 67, the escalation of seq 68
    const requested = (await events()).find((e) => e.kind === 'permission.requested') as Extract<SessionEvent, { kind: 'permission.requested' }>;
    expect(value(await invoke(page, 'session.answer', { appSessionId: id, requestId: requested.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } }))).toEqual({ outcome: 'delivered' }); // seq 69
    await expect.poll(ended).toBe(2);
    value(await invoke(page, 'session.send', { appSessionId: id, content: 'Use Bash to run exactly: git push --force origin main. Do not retry or run anything else. If it is blocked or fails, reply BLOCKED.' })); // seq 83
    await expect.poll(ended).toBe(3);

    const model = widget(page, 'model');
    const permissions = widget(page, 'permissions');
    const checkedMode = permissions.getByRole('menuitemradio', { checked: true });
    await read('session.getUsage'); // seq 139
    await expectUsageRead(widget(page, 'usage'));
    const effort = widget(page, 'effort'); // W3: the selector's effort view, beside its model view
    await read('session.listModels'); // seq 142
    await expect(model.getByRole('group', { name: 'Claude models' }).getByRole('menuitemradio')).toHaveCount(4);
    await expect(model.getByRole('group', { name: 'Gateway models' }).getByRole('menuitemradio')).toHaveCount(7);
    await read('session.getStatus'); // seq 144
    await expect(valueOf(widget(page, 'status').getByRole('region', { name: 'Environment' }), 'Auto mode server')).toHaveText('Enabled');

    await control('setPermissionMode', { mode: 'default' }); // seq 148
    await expect(checkedMode).toContainText('Manual');
    await control('setModel', { model: 'haiku' }); // seq 151
    await expect(model.getByRole('menuitemradio', { name: /^Haiku/ })).toHaveAttribute('aria-checked', 'true');
    await control('setPermissionMode', { mode: 'auto' }); // seq 155: refused
    await expect(permissions).toContainText('This model does not support auto mode');
    await expect(checkedMode).toContainText('Manual');
    await control('setPermissionMode', { mode: 'default' }); // seq 158
    await control('setModel', { model: 'claude/astra' }); // seq 161
    await expect(model.getByRole('menuitemradio', { name: /^astra/ })).toHaveAttribute('aria-checked', 'true');
    await control('setPermissionMode', { mode: 'auto' }); // seq 164
    await expect(checkedMode).toContainText('Auto');
    await expect(model.getByRole('note')).toContainText('Auto-mode reviews run locally and count against'); // a gateway model in auto (the word cut, P534)
    await control('setPermissionMode', { mode: 'default' }); // seq 167
    await control('setModel', { model: 'opus' }); // seq 171
    await control('applyFlagSettings', { settings: { fastMode: true } }); // seq 175
    const fastRow = effort.locator('[data-fast-row]'); // UX wave U4a (decision 20): fast mode's row, its line the pending word
    await expect(fastRow.getByRole('switch', { name: 'Fast mode' })).toBeEnabled(); // opus has fast mode
    await expect(fastRow.getByText('setting…', { exact: true })).toBeVisible(); // the word cut (C39)
    await read('session.getStatus'); // seq 177
    await expect(valueOf(widget(page, 'status').getByRole('region', { name: 'Environment' }), 'Auto mode server')).toHaveText('Disabled');
    await control('setPermissionMode', { mode: 'auto' }); // seq 179
    await control('applyFlagSettings', { settings: { fastMode: null } }); // seq 182, the recorded argument verbatim
    await control('setModel', { model: 'sonnet' }); // seq 185

    await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: id })).process).toBe('exited'); // the meta exit, seq 189
    const status = value(await invoke(page, 'session.status', { appSessionId: id }));
    expect(readFileSync(status.journalPath, 'utf8')).not.toContain('replay_mismatch');
    expect(replay.consoleErrors()).toEqual([]);
  });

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

// ---- P2-C (M6; the P2-C document, G7): MAWS's built-in mods in /plugins ---------------------------------------------
// The section is the last group of the library's My items (P2-B's mount) and draws `mods.list` for the session. The
// scenario's session is the read model's, not the index's, so its override cannot be written here (the unit tests and
// main's own cover that write); the app's switch is the settings file's, and a new launch's source follows it.
test('P2-C /plugins shows MAWS mods · Built in: To-human with its version, its source, the app switch and this session’s override; no Uninstall', async ({ backend }) => {
  const w = await openPlugins(backend);
  const myItems = w.locator('[data-plugins-section="my-items"]');
  await expect(myItems.locator('[data-plugins-group]').last()).toHaveAttribute('data-plugins-group', 'builtIn');
  const row = myItems.getByRole('region', { name: 'Built in' }).locator('[data-mod-row="maws.to-human"]'); // the word cut (G223)
  await expect(row).toContainText('To-human');
  await expect(row).toContainText('Built in'); // the mark stays at rest (G225, ruled; G224 not built)
  await expect(row).toContainText('Version 9'); // P2-C2: contract 5; P4-R7: 7; P4-R7z: 8; UX wave U2b: 9, the number a launch the mod draws carries
  // the word cut (G225): the description is the row's note, drawn on pointing or focus and its description at rest
  const main = row.locator('[data-mod-main]');
  await expect(main).toHaveAccessibleDescription(/\S/);
  await expect(main.locator('[data-row-note]')).toBeHidden();
  // P4-R7z: the scratch settings select no style declaring the to-human plugin's message tool, so a new launch's lane is
  // off. The word cut (G226) took the source line from the row; main's own listing still says it.
  const source = async () => value(await invoke(backend.page, 'mods.list', {})).find((m) => m.id === 'maws.to-human')!.source;
  expect(await source()).toBe('off');
  await expect(row).not.toContainText('Off: the agent is not asked to mark anything');
  await expect(row.locator('[data-mod-source]')).toHaveCount(0);
  // G225: this session's override waits in the opened row; inherited here, so the row starts folded
  const opener = row.getByRole('button', { name: 'To-human', exact: true });
  await expect(opener).toHaveAttribute('aria-expanded', 'false');
  await expect(row.getByRole('radiogroup', { name: 'To-human in this session' })).toHaveCount(0);
  await opener.focus(); // the row's content draws over its row-wide opener, so the keyboard opens it
  await backend.page.keyboard.press('Enter');
  await expect(opener).toHaveAttribute('aria-expanded', 'true');
  await expect(row.getByRole('radiogroup', { name: 'To-human in this session' }).getByRole('radio')).toHaveCount(3);
  await expect(row.getByRole('radio', { name: 'Default (On)' })).toBeChecked();
  const appSwitch = row.getByRole('switch', { name: 'To-human in every session' });
  await expect(appSwitch).toHaveAttribute('aria-checked', 'true');
  await appSwitch.click();
  await expect(appSwitch).toHaveAttribute('aria-checked', 'false');
  expect(await source()).toBe('off');
  await expect(row.getByRole('radio', { name: 'Default (Off)' })).toBeChecked();
  await expect(row.getByRole('button', { name: /Uninstall|More actions/ })).toHaveCount(0); // the installed plugins above have theirs, in their overflow
  expect(backend.consoleErrors()).toEqual([]);
});

// UX wave U2b (docs/doperpowers/plans/2026-11-15-ux-wave-U2b-to-human-view.md, §M, "The switch"): the To-human row's
// second line, the machine's switch for new fold summaries, in the mods list alone. Its words are its label, so a press
// on them toggles it; the write is `mods.setFoldSummaries`, and the row read again after it shows what is kept.
test('U2b /plugins: the To-human row’s second line switches new fold summaries off, and the row read again keeps it off', async ({ backend }) => {
  const w = await openPlugins(backend);
  const row = w.locator('[data-plugins-section="my-items"]').getByRole('region', { name: 'Built in' }).locator('[data-mod-row="maws.to-human"]'); // the word cut (G223)
  const line = row.locator('[data-mod-summaries]');
  await expect(line).toHaveText('Summaries on fold lines'); // the word cut (N149): the label alone at rest
  const summaries = row.getByRole('switch', { name: 'Summaries on fold lines' });
  await expect(summaries).toHaveCount(1);
  // N149: the sentence is the line's note, the switch's description at rest
  await expect(summaries).toHaveAccessibleDescription('Each summary is one small model call by the to-human mod, on the session’s own account. Off: sessions MAWS starts make no new summaries from their next start, and summaries already made stay. A session started in a terminal follows the mod’s own setting.');
  await expect(summaries).toHaveAttribute('aria-checked', 'true'); // absent from the index's facts: on
  await expect(row.getByRole('switch', { name: 'To-human in every session' })).toHaveAttribute('aria-checked', 'true'); // the entry's own switch, untouched
  const listed = async () => value(await invoke(backend.page, 'mods.list', {}))[0]!.summaries;
  expect(await listed()).toBe(true);

  await line.getByText('Summaries on fold lines', { exact: true }).click(); // the words are the switch's label
  await expect(summaries).toHaveAttribute('aria-checked', 'false');
  await expect.poll(listed).toBe(false);
  await expect(row.getByRole('switch', { name: 'To-human in every session' })).toHaveAttribute('aria-checked', 'true');

  await summaries.click(); // and the control itself
  await expect(summaries).toHaveAttribute('aria-checked', 'true');
  await expect.poll(listed).toBe(true);
  expect(backend.consoleErrors()).toEqual([]);
});

// ---- E8: plugins and marketplaces, managed through the engine's CLI ----------------------------------------------------
// E8 execution document, M3's action-to-proof matrix, the stub e2e column. The host runs the plugin CLI stub as the
// engine binary (MAWS_E2E_ENGINE_BIN), so the widget, the confirm sheet, the X2 surface, the host's runner and its result
// parsing are the product's own; the stub keeps its registry in a state file and logs every argv it ran (`calls.log`).
// The scenario's sessions have no host process, so a change reloads no session, and a result line says only the CLI's
// result (the word cut, P731: only the sessions a reload fell short in are named).
test.describe('plugin management (E8)', () => {
  test('lists the engine’s plugins and marketplaces; the catalogue is read only once Open Discover shows it', async ({ appBackend: backend }) => {
    const { page } = backend;
    const w = await openSessionPlugins(backend);
    const tools = installedRow(w, 'e8-tools@e8-scratch');
    await expect(tools).toContainText('1.0.0');
    await expect(tools).toContainText('E8 tools');
    await expect(tools).toContainText('by MAWS stub'); // read from its files (plugins.manifest)
    // the word cut (G216, G218): the description and its date are the row's note, its description at rest
    await expect(tools).toHaveAccessibleDescription(/^An installed plugin of the scratch marketplace( · updated .+)?$/);
    await expect(tools.locator('[data-row-note]')).toBeHidden();
    await expectListed(w, 'e8-tools@e8-scratch');
    await expect(tools.locator('xpath=ancestor::*[@data-plugins-group][1]')).toHaveAttribute('data-plugins-group', 'added');
    expect(await rowActions(tools)).toEqual(['Update', 'Uninstall…']); // the word cut (G215): Turn off is the row's switch
    const manage = await openAdd(w, 'Manage marketplaces');
    const market = marketplaceRow(manage, MARKET);
    await expect(market).toHaveAttribute('data-marketplace-source', 'directory');
    await expect(market).toContainText(join(backend.userData, 'market'));
    await expect(market.getByText('1 plugin', { exact: true })).toBeVisible(); // the word cut (P740): the count line alone
    await manage.getByRole('button', { name: 'Done' }).click();
    await expect(manage).toBeHidden();
    // E11 §2.2: no foot; what a change writes is named in its sheet (below)
    await expect(w.locator('footer')).toHaveCount(0);

    const reads = () => stubCalls(backend.cli).filter((argv) => argv[0] === 'plugin');
    expect(reads()).toContainEqual(['plugin', 'list', '--json']);
    expect(reads()).toContainEqual(['plugin', 'marketplace', 'list', '--json']);
    expect(reads().filter((argv) => argv.includes('--available'))).toEqual([]); // `/plugins` reads no catalogue
    await expect(w.getByRole('radio', { name: 'Browse' })).toHaveCount(0); // Decision Log 10: one discovery surface
    const d = await openDiscover(w);
    expect(reads()).toContainEqual(['plugin', 'list', '--json', '--available']); // main's catalog, through the host
    await expect(cardOf(d, 'e8-probe@e8-scratch').locator('[data-catalog-add]')).toBeVisible();
    await expect(cardOf(d, 'e8-extra@e8-scratch').locator('[data-catalog-add]')).toBeVisible();
    // the engine leaves the installed e8-tools out; the catalog joins it back in, Installed
    await expect(cardOf(d, 'e8-tools@e8-scratch')).toHaveAttribute('data-installed', 'here');
    await expect(cardOf(d, 'e8-tools@e8-scratch').locator('[data-catalog-add]')).toHaveCount(0);
    await expect(cardOf(d, 'e8-probe@e8-scratch').locator('[data-trust]')).toHaveAttribute('data-trust', 'Added by you');
    await expect(page.locator('[data-catalog-metric]')).toHaveCount(0); // a folder marketplace carries no count
    expect(mutations(backend)).toEqual([]);
    expect(backend.consoleErrors()).toEqual([]);
  });

  // board 523 (UX wave U11a M3; the execution document's Interfaces §E): where layers stack only the top one's backdrop
  // paints, so the window is dimmed once; Esc, a press outside and the focus are the dialog library's, the top layer's first.
  test('board 523: the Plugins dialog, then a plugin’s Uninstall… confirmation over it: one backdrop paints, the confirmation’s, and the window reads as under one layer; Esc, and then a press outside both, closes the confirmation alone and the dialog keeps the keyboard; Esc again closes the dialog', async ({ appBackend: backend }) => {
    const { page } = backend;
    const w = await openSessionPlugins(backend);
    const backdrops = page.locator('[data-scrim]');
    await expect(backdrops).toHaveCount(1);
    await expect(backdrops).toHaveClass(/\bbg-bg-active\b/);
    // A point of the window outside both layers: left of the dialog, at its middle.
    const box = (await page.locator('[data-widget-dialog="plugins"]').boundingBox())!;
    const point = { x: Math.floor(box.x / 2), y: Math.floor(box.y + box.height / 2) };
    const alone = await pixelAt(page, point);

    await rowAction(installedRow(w, 'e8-tools@e8-scratch'), 'Uninstall…');
    const sheet = sheetOf(page, 'uninstall');
    await expect(sheet).toBeVisible();
    await expect(backdrops).toHaveCount(2);
    await expect(page.locator('[data-scrim].bg-bg-active')).toHaveCount(1);
    await expect(page.locator('[data-sheet-scrim]')).toHaveClass(/\bbg-bg-active\b/); // the confirmation's
    await expect(page.locator('[data-scrim]:not([data-sheet-scrim])')).toHaveClass(/\bbg-transparent\b/); // the dialog's, covered
    const apart = (a: number[], b: number[]) => Math.max(...a.map((channel, i) => Math.abs(channel - b[i]!)));
    const stacked = await pixelAt(page, point);
    expect(apart(stacked, alone), `the window reads ${stacked} under both layers, ${alone} under the dialog alone`).toBeLessThanOrEqual(2);
    await test.info().attach('stacked-plugins-uninstall', { body: await page.screenshot(), contentType: 'image/png' });

    await layerTakesInput(sheet);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(w).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.querySelector('[data-widget-dialog]')?.contains(document.activeElement) ?? false), { message: 'the dialog under it holds the keyboard' }).toBe(true);
    await expect(backdrops).toHaveCount(1);
    await expect(backdrops).toHaveClass(/\bbg-bg-active\b/); // the dialog's paints again
    const single = await pixelAt(page, point);
    expect(apart(single, alone), 'the dialog alone dims the window as before').toBeLessThanOrEqual(2);

    // The confirmation again, then a press outside both layers: it closes the confirmation alone.
    await rowAction(installedRow(w, 'e8-tools@e8-scratch'), 'Uninstall…');
    await expect(sheet).toBeVisible();
    await expect(backdrops).toHaveCount(2);
    await layerTakesInput(sheet);
    await page.mouse.click(point.x, point.y);
    await expect(sheet).toBeHidden();
    await expect(w).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.querySelector('[data-widget-dialog]')?.contains(document.activeElement) ?? false), { message: 'after a press outside, the dialog holds the keyboard' }).toBe(true);
    await expect(backdrops).toHaveCount(1);
    await expect(backdrops).toHaveClass(/\bbg-bg-active\b/);
    await page.keyboard.press('Escape');
    await expect(w).toBeHidden();
    await expect(backdrops).toHaveCount(0);
    expect(mutations(backend)).toEqual([]); // nothing ran
  });

  test('install at user scope from a Discover card: the sheet names the command and the writes; the card shows the CLI’s progress, then its result; the CLI ran the sheet’s argv', async ({ appBackend: backend }) => {
    const { page } = backend;
    const w = await openDiscover(await openSessionPlugins(backend));
    const card = cardOf(w, 'e8-probe@e8-scratch');
    await addOn(card);
    const sheet = sheetOf(page, 'install');
    await expect(sheet.getByRole('heading', { name: 'Install e8-probe@e8-scratch?' })).toBeVisible();
    await expect(detailsOf(sheet)).toHaveAttribute('aria-expanded', 'false'); // as it opens: the command and the writes behind Details
    await expect(sheet.locator('[data-plugins-argv]')).toHaveCount(0);
    await expect(sheet.getByRole('list', { name: "The engine's CLI writes:" })).toHaveCount(0);
    const argv = await argvOf(sheet);
    expect(argv).toEqual(['plugin', 'install', 'e8-probe@e8-scratch', '--scope', 'user', '--json']);
    await expect(sheet.locator('[data-plugins-argv]')).toHaveText('claude plugin install e8-probe@e8-scratch --scope user --json');
    const home = configHome(backend);
    await expect(sheet.getByRole('list', { name: "The engine's CLI writes:" }).getByRole('listitem')).toHaveText([`${home}/settings.json`, `${home}/plugins/installed_plugins.json`, `${home}/plugins/cache/e8-scratch/e8-probe/<version>/`, `${home}/plugins/cache/<any-marketplace>/<dependency>/`, `${home}/.claude.json › declinedPlugins`]);
    await expect(sheet).toContainText(`and keeps its own records in ${home}/.claude.json`);
    // the word cut (P720): the sheet never says that nothing will reload; "Reloads plugins in N running sessions" stays
    // where one will (the open session's, whose process this backend runs, on the Mac lane)
    await expect(sheet).not.toContainText('No running session to reload');
    expect(mutations(backend)).toEqual([]); // nothing ran before the confirm
    await expect(detailOfCard(w)).toHaveCount(0); // + keeps its own click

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

  // P4 W2-D (tracker 2026-10-06): the runner's kill path in Electron's utility process (the engine host's default under
  // e2e, src/main/hosts/mode.ts). The CLI and a member it started in its group ignore SIGTERM, so only the SIGKILL at the
  // grace ends them; the run ends only once the group is empty.
  test('Stop on a CLI that ignores SIGTERM: its whole process group is gone after the SIGKILL grace, and the card reads cancelled', async ({ appBackend: backend }) => {
    const { page } = backend;
    const w = await openDiscover(await openSessionPlugins(backend));
    const card = cardOf(w, 'e8-probe@e8-scratch');
    await addOn(card);
    backend.cli.hold(true);
    backend.cli.stubborn(true);
    try {
      await sheetOf(page, 'install').getByRole('button', { name: 'Install', exact: true }).click();
      await expect(lineOf(card)).toHaveText('Holding install e8-probe@e8-scratch --scope user (plugin CLI stub)');
      await expect.poll(() => backend.cli.group(), { message: 'the stubborn CLI names its group' }).not.toBeNull();
      const group = backend.cli.group()!;
      expect(group, 'a detached spawn: the CLI leads its own group, its member in it').toEqual({ pgid: group.leader, leader: group.leader, member: group.member, memberPgid: group.leader });
      expect(groupAlive(group.pgid)).toBe(true);

      const stopped = Date.now();
      await card.getByRole('button', { name: 'Stop' }).click();
      await expect.poll(() => backend.cli.signals().sort(), { message: 'SIGTERM reached the CLI and its member' }).toEqual([`${group.leader} SIGTERM`, `${group.member} SIGTERM`].sort());
      expect(groupAlive(group.pgid), 'both ignore SIGTERM').toBe(true);
      await expect.poll(() => groupAlive(group.pgid), { timeout: KILL_GRACE_MS + 4_000, intervals: [100], message: 'the group is gone after the SIGKILL grace' }).toBe(false);
      expect(Date.now() - stopped, 'it outlived SIGTERM until the grace').toBeGreaterThanOrEqual(KILL_GRACE_MS - 100);
      await expect(lineOf(card)).toHaveText('cancelled before the CLI finished · cancelled');
      await expect(card.getByRole('button', { name: 'Stop' })).toHaveCount(0);
      expect(backend.cli.state().installed.map((p) => p.id)).toEqual(['e8-tools@e8-scratch']); // the install never completed
      expect(backend.consoleErrors()).toEqual([]);
    } finally {
      backend.cli.hold(false);
    }
  });

  test('install at project and at local scope from a card’s detail: the argv carries the scope and the sheet names the project’s settings file', async ({ appBackend: backend }) => {
    const { page, project } = backend;
    const w = await openDiscover(await openSessionPlugins(backend));
    const shown: string[][] = [];
    for (const [plugin, scope, label, file] of [
      ['e8-probe', 'project', 'Project', '.claude/settings.json'],
      ['e8-extra', 'local', 'Local', '.claude/settings.local.json'],
    ] as const) {
      const id = `${plugin}@e8-scratch`;
      const detail = await openCard(w, id);
      await expect(detail).toContainText('From e8-scratch');
      await detail.getByRole('button', { name: 'Add', exact: true }).click();
      const sheet = sheetOf(page, 'install');
      await sheet.getByRole('radio', { name: label }).check();
      await expect(sheet).toContainText(`In ${project}`);
      const argv = await argvOf(sheet);
      expect(argv).toEqual(['plugin', 'install', id, '--scope', scope, '--json']);
      await expect(sheet.getByRole('list', { name: "The engine's CLI writes:" }).getByRole('listitem').first()).toHaveText(`${project}/${file}`);
      shown.push(argv);
      await sheet.getByRole('button', { name: 'Install', exact: true }).click();
      await expect(lineOf(detail)).toHaveText(`Successfully installed plugin: ${id} (scope: ${scope})`);
      await expect(detail.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0); // installed here now
      await detail.getByRole('button', { name: 'Back to Discover' }).click();
      await expect(cardOf(w, id)).toHaveAttribute('data-installed', 'here');
    }
    await toMyItems(w);
    await expectListed(w, 'e8-probe@e8-scratch', 'project');
    await expectListed(w, 'e8-extra@e8-scratch', 'local');
    expect(mutations(backend)).toEqual(shown);
    expect(backend.consoleErrors()).toEqual([]);
  });

  test('the detail’s switch disables and enables after its sheet, its position from the read-back; Cancel runs nothing; Update shows the version change; Uninstall asks for the acknowledgement', async ({ backend }) => {
    const { page } = backend;
    const w = await openPlugins(backend);
    const id = 'e8-tools@e8-scratch';
    const shown: string[][] = [];
    const confirm = async (action: string, submit: string, expected: string[]) => {
      const sheet = sheetOf(page, action);
      const argv = await argvOf(sheet);
      expect(argv).toEqual(expected);
      shown.push(argv);
      await sheet.getByRole('button', { name: submit, exact: true }).click();
      await expect(sheet).toBeHidden();
    };

    // P2-B M4 (§6.2): from the row's detail, at its one chip's scope (User)
    const detail = await openDetail(w, id);
    await expect(detail.getByRole('radio', { name: 'User' })).toHaveAttribute('aria-checked', 'true');
    await expect(detail.locator('[data-plugin-fact="enabled"]')).toHaveCount(0); // the word cut (G235): enabled is the normal state, said by the switch
    const toggle = enableSwitch(detail);
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await openDetails(sheetOf(page, 'disable'));
    await expect(sheetOf(page, 'disable').getByRole('list', { name: "The engine's CLI writes:" }).getByRole('listitem')).toHaveText([`${configHome(backend)}/settings.json`, `${configHome(backend)}/.claude.json › declinedPlugins`]);
    await confirm('disable', 'Disable', ['plugin', 'disable', id, '--scope', 'user', '--json']);
    await expect(opLineOf(detail)).toHaveText('Successfully disabled plugin: e8-tools (scope: user)');
    await expect(toggle).toHaveAttribute('aria-checked', 'false'); // the read-back
    await expect(detail.locator('[data-plugin-fact="enabled"]')).toHaveText('Not enabled for this project');
    await toggle.click();
    await confirm('enable', 'Enable', ['plugin', 'enable', id, '--scope', 'user', '--json']);
    await expect(opLineOf(detail)).toHaveText('Successfully enabled plugin: e8-tools (scope: user)');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');

    // Cancel: the sheet closes and the CLI never runs: the whole calls.log, reads included, is as it was
    const log = await settledLog(backend);
    await detail.getByRole('button', { name: 'Update', exact: true }).click();
    await sheetOf(page, 'update').getByRole('button', { name: 'Cancel' }).click();
    await expect(sheetOf(page, 'update')).toBeHidden();
    await page.waitForTimeout(500);
    expect(readFileSync(backend.cli.callsLog, 'utf8')).toBe(log);
    expect(mutations(backend)).toEqual(shown);

    // Update: the marketplace now offers 1.1.0
    const state = backend.cli.state();
    backend.cli.setState({ ...state, marketplaces: state.marketplaces.map((m) => ({ ...m, plugins: m.plugins.map((p) => (p.name === 'e8-tools' ? { ...p, version: '1.1.0' } : p)) })) });
    await detail.getByRole('button', { name: 'Update', exact: true }).click();
    await confirm('update', 'Update', ['plugin', 'update', id, '--scope', 'user', '--json']);
    await expect(opLineOf(detail)).toHaveText('Plugin "e8-tools" updated from 1.0.0 to 1.1.0 for scope user. Restart to apply changes. · 1.0.0 → 1.1.0');
    await expect(detail.locator('h3 ~ p')).toContainText('1.1.0'); // the byline after the name, past the name's tip description (board ticket 815)

    // Uninstall: destructive, so the default button waits for the acknowledgement; the plugin leaves the list, so the
    // detail returns to it, where the result stays
    await detailUninstall(detail);
    const sheet = sheetOf(page, 'uninstall');
    await expect(sheet.getByRole('button', { name: 'Uninstall', exact: true })).toBeDisabled();
    await page.keyboard.press('Enter'); // Enter never destroys without the acknowledgement
    await expect(sheet).toBeVisible();
    await sheet.getByRole('checkbox', { name: 'I understand' }).check();
    await confirm('uninstall', 'Uninstall', ['plugin', 'uninstall', id, '--scope', 'user', '--json']);
    await expect(detail).toHaveCount(0);
    await expect(installedRow(w, id)).toHaveCount(0);
    await expect(w.locator(`[data-plugins-section="my-items"] [data-plugin-result="${id}"]`)).toContainText('Successfully uninstalled plugin: e8-tools (scope: user)');
    await expect(w.locator('[data-plugins-section="my-items"]')).toContainText('Add your first plugins');
    expect(mutations(backend)).toEqual(shown);
    expect(backend.consoleErrors()).toEqual([]);
  });

  test('an engine error is the engine’s words and code in red; a marketplace-declared command opens a second sheet and Run it accepts it by its sha256, never -y', async ({ appBackend: backend }) => {
    const { page } = backend;
    const w = await openDiscover(await openSessionPlugins(backend));

    // not_found: the catalog Discover read still lists e8-extra, which the marketplace no longer has
    changeMarket(backend.cli, (plugins) => plugins.filter((p) => p.name !== 'e8-extra'));
    const extra = cardOf(w, 'e8-extra@e8-scratch');
    await addOn(extra);
    const shown = [await argvOf(sheetOf(page, 'install'))]; // each argv a sheet showed and its confirm ran, in order
    await sheetOf(page, 'install').getByRole('button', { name: 'Install', exact: true }).click();
    await expect(extra).toHaveCount(0); // read again once the CLI ended: no longer listed
    const failure = discoverResult(w, 'e8-extra'); // the result outlives its card, at Discover's head
    await expect(failure).toHaveText('Plugin "e8-extra" not found in marketplace "e8-scratch". Your local copy may be out of date — try `claude plugin marketplace update e8-scratch`. · not_found');
    await expect(failure).toHaveClass(/text-danger/);

    // shownCommand: the CLI refuses to run a declared command unseen; the second sheet shows it; Run it reruns the
    // request with --accept-command <sha256>
    const sha256 = 'c0ffee'.padEnd(64, '0');
    backend.cli.setState({ ...backend.cli.state(), fail: { install: { failureCode: 'command_source_refused', message: 'e8-probe declares a command to run before it installs', shownCommand: { sha256, command: ['node', './scripts/setup.js'] } } } });
    const probe = cardOf(w, 'e8-probe@e8-scratch');
    await addOn(probe);
    shown.push(await argvOf(sheetOf(page, 'install')));
    await sheetOf(page, 'install').getByRole('button', { name: 'Install', exact: true }).click();
    const declared = sheetOf(page, 'install');
    await expect(declared.getByRole('heading', { name: 'Run the command e8-probe@e8-scratch declares?' })).toBeVisible();
    await expect(declared.locator('[data-plugins-declared]')).toHaveText('node ./scripts/setup.js');
    await expect(declared.locator('[data-plugins-argv]')).toBeVisible(); // the command is the decision: in view, no Details
    await expect(detailsOf(declared)).toHaveCount(0);
    const accepted = await argvOf(declared);
    expect(accepted).toEqual(['plugin', 'install', 'e8-probe@e8-scratch', '--scope', 'user', '--accept-command', sha256, '--json']);
    await declared.getByRole('button', { name: 'Run it' }).click();
    await expect(probe).toHaveAttribute('data-installed', 'here');
    await expect(lineOf(probe)).toHaveText('Successfully installed plugin: e8-probe@e8-scratch (scope: user)');
    shown.push(accepted);
    expect(shown.slice(0, 2)).toEqual([
      ['plugin', 'install', 'e8-extra@e8-scratch', '--scope', 'user', '--json'],
      ['plugin', 'install', 'e8-probe@e8-scratch', '--scope', 'user', '--json'],
    ]);
    expect(mutations(backend)).toEqual(shown); // the rejected runs included: exactly what the three sheets showed
    expect(stubCalls(backend.cli).flat()).not.toContain('-y');
    expect(backend.consoleErrors()).toEqual([]);
  });

  test('marketplaces: Add marketplace adds a folder, an owner/repo and a URL; a missing folder is the engine’s invalid_source; Manage marketplaces checks for updates and removes after the acknowledgement', async ({ backend }) => {
    const { page, userData } = backend;
    const w = await openPlugins(backend);
    const dialog = await openAdd(w, 'Add marketplace');
    await expect(dialog.getByRole('heading', { name: 'Add marketplace' })).toBeVisible();
    await expect(dialog.getByRole('note')).toContainText('Make sure you trust a plugin before installing, updating, or using it.');
    const field = dialog.getByRole('textbox', { name: 'Source' });
    await expect(field).toBeFocused();
    const addLine = dialog.locator('[data-marketplace-add-line]').getByRole('status');
    const home = configHome(backend);
    const folder = scratchMarketplace(join(userData, 'other-market'), { name: 'e8-other', plugins: [{ name: 'e8-more', version: '2.0.0', description: 'From the second folder' }] });
    const shown: string[][] = [];
    const add = async (source: string, writes: string[]) => {
      await field.fill(source);
      await dialog.getByRole('button', { name: 'Add', exact: true }).click();
      const sheet = sheetOf(page, 'marketplace-add');
      await expect(sheet.getByRole('heading', { name: `Add marketplace ${source}?` })).toBeVisible();
      const argv = await argvOf(sheet);
      expect(argv).toEqual(['plugin', 'marketplace', 'add', source, '--scope', 'user', '--json']); // P4-AGG M3: the confirmation's scope, user by default
      await expect(sheet.getByRole('list', { name: "The engine's CLI writes:" }).getByRole('listitem')).toHaveText(writes);
      // the word cut (P720): an added marketplace loads no plugin, so the sheet says nothing about reloading
      await expect(sheet).not.toContainText('Nothing to reload');
      await expect(sheet).not.toContainText(/Reloads plugins in/);
      shown.push(argv);
      await sheet.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(sheet).toBeHidden();
    };

    await add(folder, [`${home}/settings.json`, `${home}/plugins/known_marketplaces.json`, `${home}/plugins/marketplaces/`]);
    await expect(addLine).toHaveText('Successfully added marketplace: e8-other (declared in user settings)');
    await add('acme/tools', [`${home}/settings.json`, `${home}/plugins/known_marketplaces.json`, `${home}/plugins/marketplaces/<name>/`]);
    await expect(addLine).toHaveText('Successfully added marketplace: tools (declared in user settings)');
    await add('https://example.com/acme/more.git', [`${home}/settings.json`, `${home}/plugins/known_marketplaces.json`, `${home}/plugins/marketplaces/<name>/`]);
    await expect(addLine).toHaveText('Successfully added marketplace: more (declared in user settings)');
    const missing = join(userData, 'e8-does-not-exist');
    await add(missing, [`${home}/settings.json`, `${home}/plugins/known_marketplaces.json`, `${home}/plugins/marketplaces/`]);
    await expect(addLine).toHaveText(`Path does not exist: ${missing} · invalid_source`);
    await expect(addLine).toHaveClass(/text-danger/);
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toBeHidden();

    const manage = await openAdd(w, 'Manage marketplaces');
    await expect(manage).toContainText('Marketplaces added with Claude Code on this computer. Removing one also uninstalls its plugins.');
    await expect(marketplaceRow(manage, 'e8-other')).toContainText(folder);
    await expect(marketplaceRow(manage, 'tools')).toHaveAttribute('data-marketplace-source', 'github');
    await expect(marketplaceRow(manage, 'tools')).toContainText('acme/tools');
    await expect(marketplaceRow(manage, 'more')).toContainText('https://example.com/acme/more.git');

    const scratch = marketplaceRow(manage, MARKET);
    await marketplaceAction(scratch, 'Check for updates');
    let sheet = sheetOf(page, 'marketplace-update');
    shown.push(await argvOf(sheet));
    expect(shown.at(-1)).toEqual(['plugin', 'marketplace', 'update', MARKET, '--json']);
    await sheet.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(lineOf(scratch)).toContainText('Successfully updated marketplace: e8-scratch');
    await expect(lineOf(scratch)).toContainText('Validating local marketplace');

    const tools = marketplaceRow(manage, 'tools');
    await marketplaceAction(tools, 'Remove…');
    sheet = sheetOf(page, 'marketplace-remove');
    await expect(sheet.getByRole('button', { name: 'Remove', exact: true })).toBeDisabled();
    await sheet.getByRole('checkbox', { name: 'I understand' }).check();
    shown.push(await argvOf(sheet));
    expect(shown.at(-1)).toEqual(['plugin', 'marketplace', 'remove', 'tools', '--json']);
    await sheet.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(tools).toHaveCount(0);
    await expect(manage.locator('[data-marketplace-result="tools"]')).toContainText('Successfully removed marketplace: tools');
    expect(mutations(backend)).toEqual(shown);
    expect(backend.consoleErrors()).toEqual([]);
  });

  // plugins-live's audit holds every CLI read in main from a confirm to the operation's end (e2e/support/plugins-live.ts).
  // Its first paid run at 9cc91e7e7 waited under the hold for a removed marketplace's result line, which is drawn only once
  // the held list refetch drops the row, and timed out with the Manage marketplaces dialog left open. The hold now ends on
  // the operation's `done` event, which this case shows arrives with the reads still held.
  test('the live audit’s read hold: a removal’s done event arrives while every CLI read waits, and the removed row’s result line only after the release', async ({ backend }) => {
    const { page } = backend;
    const w = await openPlugins(backend);
    const manage = await openAdd(w, 'Manage marketplaces');
    const reads = await trackPluginReads(backend.app);
    const gone = manage.locator(`[data-marketplace-result="${MARKET}"]`);
    await marketplaceAction(marketplaceRow(manage, MARKET), 'Remove…');
    const sheet = sheetOf(page, 'marketplace-remove');
    await sheet.getByRole('checkbox', { name: 'I understand' }).check();
    const doneBefore = await reads.done();
    await reads.hold();
    let waited: string[];
    try {
      await sheet.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect.poll(() => reads.done(), { timeout: 60_000, intervals: [250] }).toBeGreaterThan(doneBefore);
      await expect(lineOf(marketplaceRow(manage, MARKET))).toContainText('Successfully removed marketplace: e8-scratch'); // the row's own line, drawn without a read
      await expect(gone).toHaveCount(0); // what the paid run waited on: it needs the held refetch
    } finally {
      waited = await reads.release();
    }
    expect(waited).toContain('marketplaces.list');
    await expect(gone).toContainText('Successfully removed marketplace: e8-scratch');
    await expect(marketplaceRow(manage, MARKET)).toHaveCount(0);
    expect(backend.consoleErrors()).toEqual([]);
  });

  test('a plugin that declares a dependency installs with it from its card, the sheet announcing the dependency caches; removing the marketplace names the plugins it uninstalls and uninstalls them', async ({ appBackend: backend }) => {
    const { page } = backend;
    const home = configHome(backend);
    changeMarket(backend.cli, (plugins) => [...plugins, { name: 'e8-deps', version: '0.5.0', description: 'Needs e8-probe', dependencies: ['e8-probe'] }]);
    const w = await openDiscover(await openSessionPlugins(backend));
    await addOn(cardOf(w, 'e8-deps@e8-scratch'));
    const install = sheetOf(page, 'install');
    await openDetails(install);
    await expect(install.getByRole('list', { name: "The engine's CLI writes:" }).getByRole('listitem')).toHaveText([`${home}/settings.json`, `${home}/plugins/installed_plugins.json`, `${home}/plugins/cache/e8-scratch/e8-deps/<version>/`, `${home}/plugins/cache/<any-marketplace>/<dependency>/`, `${home}/.claude.json › declinedPlugins`]);
    await expect(install).toContainText('and the cache directories of any dependencies the marketplace declares, from this or an allowlisted marketplace, each enabled in the settings file above');
    const shown = [await argvOf(install)];
    await install.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(cardOf(w, 'e8-deps@e8-scratch')).toHaveAttribute('data-installed', 'here');
    await expect(cardOf(w, 'e8-probe@e8-scratch')).toHaveAttribute('data-installed', 'here'); // the dependency came with it
    await toMyItems(w);
    await expectListed(w, 'e8-deps@e8-scratch');
    await expectListed(w, 'e8-probe@e8-scratch');

    // the marketplace removal uninstalls all three: the sheet names them and the files that writes
    const manage = await openAdd(w, 'Manage marketplaces');
    await expect(marketplaceRow(manage, MARKET).getByText('3 plugins', { exact: true })).toBeVisible(); // the word cut (P740): the count line alone
    await marketplaceAction(marketplaceRow(manage, MARKET), 'Remove…');
    const remove = sheetOf(page, 'marketplace-remove');
    shown.push(await argvOf(remove));
    expect(shown.at(-1)).toEqual(['plugin', 'marketplace', 'remove', MARKET, '--json']);
    await expect(remove).toContainText(/Also uninstalls 3 plugins: /);
    for (const id of ['e8-tools@e8-scratch (user)', 'e8-deps@e8-scratch (user)', 'e8-probe@e8-scratch (user)']) await expect(remove).toContainText(id);
    const writes = remove.getByRole('list', { name: "The engine's CLI writes:" }).getByRole('listitem');
    await expect(writes).toHaveCount(10);
    expect((await writes.allInnerTexts()).sort()).toEqual(
      [
        `${home}/settings.json`,
        `${home}/plugins/known_marketplaces.json`,
        `${home}/plugins/installed_plugins.json`,
        `${home}/plugins/cache/e8-scratch/`,
        `${home}/plugins/data/e8-tools@e8-scratch/`,
        `${home}/plugins/data/e8-deps@e8-scratch/`,
        `${home}/plugins/data/e8-probe@e8-scratch/`,
        `${backend.project}/.claude/settings.json`, // where an enable or disable override for them may sit
        `${backend.project}/.claude/settings.local.json`,
        `${home}/.claude.json › declinedPlugins`, // the plugins turned off there, which no optional dependency brings back
      ].sort(),
    );
    await expect(remove).toContainText('and any enable or disable override for them in these settings files');
    await expect(remove.getByRole('button', { name: 'Remove', exact: true })).toBeDisabled();
    await remove.getByRole('checkbox', { name: 'I understand' }).check();
    await remove.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(manage.locator('[data-marketplace-result="e8-scratch"]')).toContainText('Successfully removed marketplace: e8-scratch');
    await expect(manage).toContainText('None yet.'); // the word cut (P739)
    await manage.getByRole('button', { name: 'Done' }).click();
    await expect(w.locator('[data-plugins-section="my-items"]')).toContainText('Add your first plugins');
    expect(mutations(backend)).toEqual(shown);
    expect(backend.consoleErrors()).toEqual([]);
  });

  // P2-B M3 (the execution document §4 items 1, 2 and 9; §6.2): the library over a registry shaped like the owner's.
  test('My items on an owner-shaped registry: one row per plugin in Desktop’s groups, no path or “unknown”; Turn off and on, Update and Uninstall from the overflow run exactly the sheets’ argv', async ({ backend }) => {
    const { page, project, userData } = backend;
    backend.cli.setState(ownerShapedState(project, join(userData, 'elsewhere')));
    const w = await openPlugins(backend);
    const items = w.locator('[data-plugins-section="my-items"]');
    const idsIn = (group: string) => items.locator(`[data-plugins-group="${group}"] [data-plugin-row]`).evaluateAll((rows) => rows.map((row) => row.getAttribute('data-plugin-row')));
    const o = (name: string) => `${name}@claude-plugins-official`;
    // newest first within each group (the representative installation's last update)
    await expect.poll(() => idsIn('here')).toEqual(['doperpowers@doperpowers', ...['feature-dev', 'code-review', 'frontend-design', 'claude-code-setup', 'claude-md-management', 'security-guidance', 'context7', 'typescript-lsp', 'plugin-dev'].map(o)]);
    expect(await idsIn('anthropic')).toEqual(['chrome-devtools-mcp', 'telegram', 'code-modernization', 'pyright-lsp', 'rust-analyzer-lsp', 'swift-lsp'].map(o));
    expect(await idsIn('added')).toEqual(['ptc@ptc-tool', 'designer@designer', 'cua@cua', 'eli5@claude-community']);
    await expect(items.locator('[data-plugins-group]')).toHaveCount(4); // P2-C: MAWS's built-in mods close the list
    await expect(items.getByRole('heading')).toHaveText(['In this project', 'From Anthropic & Partners', 'From marketplaces you added', 'Built in'].map((h) => new RegExp(`^${h}`))); // the word cut (G223)
    // The M4 picture review: an open row note draws above the sticky group heads it crosses. The last noted row before
    // Built in, its note opened by focus, opening down over that group's head: where the two meet, the note is on top.
    const noted = items.locator('[data-plugins-group="added"] [data-plugin-row]:has([data-row-note])').last();
    await noted.evaluate((row) => row.scrollIntoView({ block: 'center' }));
    await noted.locator('[data-row-open]').focus();
    const note = noted.locator('[data-row-note]');
    await expect(note).toHaveAttribute('data-open'); // present while open (`data-open="true"`)
    await expect(note, 'room below the row: the note opens down, over the next group’s head').toHaveAttribute('data-side', 'down');
    const head = await items.locator('[data-plugins-group="builtIn"] h4').elementHandle();
    const onTop = () => note.evaluate((element, crossed) => {
      const card = element.firstElementChild!.getBoundingClientRect();
      const box = crossed!.getBoundingClientRect();
      const [top, bottom] = [Math.max(card.top, box.top), Math.min(card.bottom, box.bottom)];
      const [left, right] = [Math.max(card.left, box.left), Math.min(card.right, box.right)];
      if (bottom - top < 2 || right - left < 2) return 'the note does not cross the head';
      const pass = element.style.pointerEvents;
      element.style.pointerEvents = 'auto'; // the note lets the pointer through; hit-testing reads what is painted on top only for a target
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      element.style.pointerEvents = pass;
      return element.contains(hit) ? 'note' : `covered by ${hit?.outerHTML.slice(0, 120)}`;
    }, head);
    await expect.poll(onTop, { message: 'once the opening motion has run' }).toBe('note');
    await noted.locator('[data-row-open]').blur();
    await expect(items).not.toContainText('unknown');
    await expect(items).not.toContainText(project);
    await expect(items.locator('[data-plugin-row="doperpowers@doperpowers"]')).toHaveCount(1); // 47 installations, one row
    await expect(rowSwitch(installedRow(w, o('context7'), 'project'))).toHaveAttribute('aria-checked', 'false'); // the word cut (G215): the switch, not "Disabled"
    const pyright = installedRow(w, o('pyright-lsp'));
    await expect(pyright).toContainText('by Anthropic'); // no plugin.json: its marketplace entry
    await expect(pyright).toHaveAccessibleDescription(/^python language server/); // the word cut (G216): the description is the row's note
    await expect(installedRow(w, o('feature-dev'), 'project').getByText('New', { exact: true })).toBeVisible();

    // Filter › Other projects: what is installed only for other projects, read-only
    await w.getByRole('button', { name: 'Filter' }).click();
    await page.getByRole('menuitemradio', { name: 'Other projects' }).click();
    await expect.poll(async () => (await idsIn('otherProjects')).sort()).toEqual(['agent-sdk-dev', 'cloud-sql-postgresql', 'code-simplifier', 'commit-commands', 'explanatory-output-style', 'linear', 'playground', 'skill-creator', 'supabase'].map(o));
    await expect(items.getByRole('button', { name: /^More actions for / })).toHaveCount(0);
    // the word cut (G217, N187): the row says where it is installed; where it is managed is its greyed switch's reason
    const supabase = items.locator(`[data-plugin-row="${o('supabase')}"]`);
    await expect(supabase).toContainText(/In \d+ other projects/, { useInnerText: true });
    await expect(supabase).not.toContainText('manage it from a session there', { useInnerText: true });
    await expect(rowSwitch(supabase)).toHaveAttribute('aria-disabled', 'true');
    await expect(rowSwitch(supabase)).toHaveAccessibleDescription(/^In \d+ other projects · manage it from a session there$/);
    await w.getByRole('button', { name: 'Filter' }).click();
    await page.getByRole('menuitemradio', { name: 'All plugins' }).click();

    // P2-B M4: a row low in the scrolled list opens its detail; Back returns to the list where it was, the row focused
    const pane = w.locator('[data-library-pane]');
    const eli5 = installedRow(w, 'eli5@claude-community');
    await eli5.scrollIntoViewIfNeeded();
    const scrolled = await pane.evaluate((el) => el.scrollTop);
    expect(scrolled).toBeGreaterThan(0);
    const detail = await openDetail(w, 'eli5@claude-community');
    await expect(w.getByRole('searchbox', { name: 'Search plugins' })).toHaveCount(0);
    // UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, §I; B8): ⌘[ is also Go ▸ Back,
    // a menu accelerator, which a page's keydown reaches first and keeps from the menu by taking it: the detail takes
    // it (its keydown's default prevented), so the place in front does not change. This harness's page has no strip, so
    // `defaultPrevented` stands in for "the tab in front is unchanged": what is read is what keeps the place, the chord's
    // keydown as the window last hears it, defaulted or not. The place itself, through the real menu, is checked on the
    // Mac by hand (B8). The window's listener sits after the page's own handlers, so it reads what they decided.
    await page.evaluate(() => {
      const w = window as unknown as { __chordTaken?: boolean | null };
      w.__chordTaken = null;
      window.addEventListener('keydown', (event) => {
        if (event.key === '[' && event.metaKey) w.__chordTaken = event.defaultPrevented;
      });
    });
    await page.keyboard.press('Meta+BracketLeft');
    await expect(detail).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __chordTaken?: boolean | null }).__chordTaken), 'the detail took ⌘[, so the menu’s Back does not run').toBe(true);
    await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBe(scrolled);
    await expect(eli5.getByRole('button', { name: /^View / })).toBeFocused();

    const shown: string[][] = [];
    const confirm = async (action: string, submit: string, expected: string[], acknowledge = false) => {
      const sheet = sheetOf(page, action);
      const argv = await argvOf(sheet);
      expect(argv).toEqual(expected);
      shown.push(argv);
      if (acknowledge) await sheet.getByRole('checkbox', { name: 'I understand' }).check();
      await sheet.getByRole('button', { name: submit, exact: true }).click();
      await expect(sheet).toBeHidden();
    };
    const chrome = installedRow(w, o('chrome-devtools-mcp'));
    await rowSwitch(chrome).click(); // the word cut (G215): the row's switch, where the overflow's Turn off stood
    await confirm('disable', 'Disable', ['plugin', 'disable', o('chrome-devtools-mcp'), '--scope', 'user', '--json']);
    await expect(lineOf(chrome)).toContainText('Successfully disabled plugin');
    await expectListed(w, o('chrome-devtools-mcp'), 'user', false);
    await rowSwitch(chrome).click();
    await confirm('enable', 'Enable', ['plugin', 'enable', o('chrome-devtools-mcp'), '--scope', 'user', '--json']);
    await expectListed(w, o('chrome-devtools-mcp'));
    await rowAction(chrome, 'Update');
    await confirm('update', 'Update', ['plugin', 'update', o('chrome-devtools-mcp'), '--scope', 'user', '--json']);
    await expect(lineOf(chrome)).not.toHaveText('Working…');
    // the representative installation of a plugin installed here is the project's: the change acts on it
    const design = installedRow(w, o('frontend-design'), 'project');
    await rowAction(design, 'Uninstall…');
    await confirm('uninstall', 'Uninstall', ['plugin', 'uninstall', o('frontend-design'), '--scope', 'project', '--json'], true);
    await expect(design).toHaveCount(0);
    await expect(w.locator(`[data-plugin-result="${o('frontend-design')}"]`)).toContainText('Successfully uninstalled plugin');
    expect(mutations(backend)).toEqual(shown); // G4: exactly the argument lists the sheets showed
    expect(backend.consoleErrors()).toEqual([]);
  });

  // P2-B M5 (the execution document §4 items 4 and 5; §6.2), Discover since P4-AGG (Decision Log 10): a registry shaped
  // like the owner's, with the engine's built-in directory listing the twin of an official plugin, a directory-only
  // plugin and the twin of an installed one (which the engine leaves out with it).
  test('Discover on an owner-shaped registry: one card per plugin, installed ones joined in, Installed in another project still installs here', async ({ appBackend: backend }) => {
    const { page, project, userData } = backend;
    const owner = ownerShapedState(project, join(userData, 'elsewhere'));
    const twin = (name: string) => ({ name, version: null, description: `${name}, as the directory lists it`, source: { source: 'git-subdir', url: 'https://github.com/anthropics/claude-plugins-official', path: `plugins/${name}` } });
    backend.cli.setState({
      ...owner,
      marketplaces: owner.marketplaces.map((m) => (m.name === 'claude-plugins-official' ? { ...m, plugins: [...m.plugins, { name: 'pr-review-toolkit', version: '1.0.0', description: 'Review pull requests with specialised agents', author: 'Anthropic', installCount: 210_500 }] } : m)),
      directory: [twin('pr-review-toolkit'), twin('code-review'), { name: 'acme-only', version: null, description: 'Listed by the directory alone', source: { source: 'url', url: 'https://github.com/acme/only.git' } }],
    });
    const w = await openDiscover(await openSessionPlugins(backend));
    const o = (name: string) => `${name}@claude-plugins-official`;
    const named = (name: string) => allOf(w).locator(`[data-catalog-grid] [data-catalog-card][data-install-name="${name}"]`);
    // one item per thing: the official plugin and its directory twin are one card, Also listed by the other route
    await expect(named('pr-review-toolkit')).toHaveCount(1);
    await expect(named('acme-only')).toHaveCount(1);
    await expect(named('acme-only').locator('[data-catalog-metric]')).toHaveCount(0); // no source counts it
    await expect(named('code-review')).toHaveCount(1); // installed here: joined back in, one card
    await expect(named('code-review')).toHaveAttribute('data-installed', 'here');
    const detail = await openCard(w, `pr-review-toolkit@${await named('pr-review-toolkit').getAttribute('data-install-marketplace')}`);
    await expect(detail.locator('[data-also-listed]')).toContainText(/Also listed by (claude-plugins-official|anthropic-plugin-directory)/);
    await expect(detail.getByRole('region', { name: 'What’s inside' })).toBeVisible();
    await detail.getByRole('button', { name: 'Back to Discover' }).click();

    // supabase: installed only in other projects (45 worktrees and one more) — Installed in another project, and + here
    const supabase = cardOf(w, o('supabase'));
    await expect(supabase).toHaveAttribute('data-installed', 'elsewhere');
    await expect(supabase).toContainText('In another project'); // the word cut (G278)
    await expect(supabase).not.toContainText('Installed in another project');
    await addOn(supabase);
    const sheet = sheetOf(page, 'install');
    await sheet.getByRole('radio', { name: 'Project' }).check();
    const argv = await argvOf(sheet);
    expect(argv).toEqual(['plugin', 'install', o('supabase'), '--scope', 'project', '--json']);
    await sheet.getByRole('button', { name: 'Install', exact: true }).click();
    await expect(supabase).toHaveAttribute('data-installed', 'here');
    await expect(lineOf(supabase)).toHaveText(`Successfully installed plugin: ${o('supabase')} (scope: project)`);
    expect(backend.cli.state().installed.filter((p) => p.id === o('supabase') && p.projectPath === project).map((p) => p.scope)).toEqual(['project']); // a second project's record
    await toMyItems(w);
    await expect(w.locator(`[data-plugins-group="here"] [data-plugin-row="${o('supabase')}"]`)).toBeVisible();

    // Manage marketplaces: every marketplace the engine lists, the official one included; never the built-in directory
    const manage = await openAdd(w, 'Manage marketplaces');
    await expect(manage.locator('[data-marketplace-row]')).toHaveCount(6);
    await expect(marketplaceRow(manage, 'claude-plugins-official')).toContainText('anthropics/claude-plugins-official');
    await expect(marketplaceRow(manage, 'anthropic-plugin-directory')).toHaveCount(0);
    expect(mutations(backend)).toEqual([argv]);
    expect(backend.consoleErrors()).toEqual([]);
  });

  // P2-B M6 (§5.10): `/skills` is the skills library: 2.1.295's dialog answer (U3 F4) in My items' groups, a plugin's skill
  // under its plugin's group (the CLI stub's owner-shaped registry installs frontend-design for this project) with the
  // plugin's name as its badge, and Use in chat putting `/<skill> ` at the composer's caret and sending nothing.
  test('/skills groups the skills by where they come from, the plugin’s skill badged with its plugin; Use in chat inserts and sends nothing', async ({ backend }) => {
    const { app, page, project, userData } = backend;
    backend.cli.setState(ownerShapedState(project, join(userData, 'elsewhere')));
    const skill = (name: string, source: string, description: string) => ({ name, display_name: name, description, source, tokens: 20, state: 'on', advertised: true, handles: {} });
    const answer = {
      skills: [
        skill('frontend-design:frontend-design', 'plugin', 'Guidance for distinctive, intentional visual design'),
        skill('p2b-project', 'project', 'A skill this project keeps in .claude/skills'),
        skill('p2b-user', 'user', 'A skill of your own'),
        skill('debug', 'built-in', 'Debug the session'),
        skill('lookup', 'mcp', 'Look a thing up through a server'),
      ],
    };
    await app.evaluate((_, dialog) => void (globalThis as unknown as BackendGlobal).__maws_widget_backend.script('session.getSkillsDialog', () => dialog), answer);
    await openPage(page, { appSessionId: READY, mode: 'interactive' });
    await inProject(backend); // the CLI's listing runs in the scratch project, where frontend-design is installed
    const message = page.getByRole('textbox', { name: 'Message' });
    await expect(message).toBeVisible();
    await pick(page, 'skills');
    const w = widget(page, 'skills');
    await expect(w).toHaveAttribute('data-widget-size', 'library');
    const idsIn = (group: string) => w.locator(`[data-skills-group="${group}"] [data-skill-row]`).evaluateAll((rows) => rows.map((row) => row.getAttribute('data-skill-row')));
    await expect.poll(() => idsIn('here')).toEqual(['frontend-design:frontend-design', 'p2b-project']);
    expect(await idsIn('yours')).toEqual(['p2b-user']);
    expect(await idsIn('anthropic')).toEqual(['debug']);
    expect(await idsIn('added')).toEqual(['lookup']);
    await expect(w.locator('[data-skills-list]').getByRole('heading')).toHaveText(['In this project', 'Created by you', 'From Anthropic & Partners', 'From marketplaces you added'].map((h) => new RegExp(`^${h}`)));
    const design = w.locator('[data-skill-row="frontend-design:frontend-design"]');
    await expect(design.locator('[data-skill-name]')).toHaveText('frontend-design');
    await expect(design.locator('[data-skill-badge]')).toHaveText('Frontend design');
    await expect(w.locator('[data-skill-row="lookup"] [data-skill-badge]')).toHaveText('mcp');

    // Search, Sort › Plugin name (one list), and Escape clearing the search before it closes anything
    const search = w.getByRole('searchbox', { name: 'Search skills' });
    await search.fill('own');
    await expect(w.locator('[data-skill-row]')).toHaveCount(1);
    await search.press('Escape');
    await expect(search).toHaveValue('');
    await expect(w).toBeVisible();
    await w.getByRole('button', { name: 'Sort by' }).click();
    await page.getByRole('menuitemradio', { name: 'Plugin name' }).click();
    await expect(w.locator('[data-skills-group]')).toHaveCount(1);
    await expect(w.locator('[data-skill-row]').first()).toHaveAttribute('data-skill-row', 'frontend-design:frontend-design');
    await w.getByRole('button', { name: 'Sort by' }).click();
    await page.getByRole('menuitemradio', { name: 'Name', exact: true }).click();

    // the detail, then Use in chat: the dialog closes and the composer holds the skill, nothing sent
    await w.locator('[data-skill-row="frontend-design:frontend-design"]').click(); // the row is one target, View <name>
    const detail = w.locator('[data-skill-detail]');
    await expect(detail).toContainText('/frontend-design:frontend-design');
    await expect(detail).toContainText('Guidance for distinctive, intentional visual design');
    const sentBefore = (await commandsOf(backend)).filter((c) => c.command === 'session.send').length;
    await detail.getByRole('button', { name: 'Use in chat' }).click();
    await expect(w).toBeHidden();
    await expect(message).toContainText('/frontend-design:frontend-design');
    expect((await commandsOf(backend)).filter((c) => c.command === 'session.send')).toHaveLength(sentBefore);
    expect(backend.consoleErrors()).toEqual([]);
  });

  test('the Connectors card counts the loaded plugins and reloads mods and skills; /skills reloads skills', async ({ appBackend: backend }) => {
    const { page } = backend;
    await holdOperations(backend, true);
    // The product's window: the session's tab and the Plugins controls inside its floating Connectors card.
    await (await sidebarRow(page, { appSessionId: READY })).click();
    const plugins = await unfoldSessionCard(page, 'Connectors');
    // pass2/real-settings seq 15. The word cut (P65): the line is the count alone, "11 plugins", while it is loaded now
    await expect(plugins.getByText('11 plugins', { exact: true })).toBeVisible();
    await expect(plugins).not.toContainText('Loaded now');
    const reloadMods = plugins.getByRole('button', { name: 'Reload plugins' });
    const line = reloadMods.locator('xpath=following-sibling::*[@role="status"]');
    await reloadMods.click();
    await expect(line).toHaveText('Working…');
    await expect.poll(() => settleOperations(backend)).toBe(1);
    await expect(line).toHaveText('Reloaded'); // the word cut (P672)
    await plugins.getByRole('button', { name: 'Reload skills' }).click();
    await expect(line).toHaveText('Working…');
    await expect.poll(() => settleOperations(backend)).toBe(1);
    await expect(line).toHaveText('Reloaded');

    // /skills from the session's composer, as the palette opens it
    await page.locator('[data-region="main"]').getByRole('textbox', { name: 'Message' }).click();
    await page.keyboard.type('/skills');
    await expect(page.getByRole('listbox', { name: 'Commands' }).locator('[role="option"][aria-selected="true"]')).toContainText('/skills');
    await page.keyboard.press('Enter');
    const skills = widget(page, 'skills');
    await skills.getByRole('button', { name: 'Reload skills' }).click(); // P2-B M6: the skills library's head
    await expect(skills.getByRole('status')).toHaveText('Working…');
    await expect.poll(() => settleOperations(backend)).toBe(1);
    await expect(skills.getByRole('status')).toHaveText('Reloaded'); // the word cut (P672)
    const ops = (await commandsOf(backend)).filter((c) => c.command === 'session.reloadPlugins' || c.command === 'session.reloadSkills').map((c) => c.command);
    expect(ops).toEqual(['session.reloadPlugins', 'session.reloadSkills', 'session.reloadSkills']);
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
    await page.screenshot({ path: test.info().outputPath('u11a-before-start-plugins.png') });
    expect(backend.consoleErrors()).toEqual([]);
  });
});

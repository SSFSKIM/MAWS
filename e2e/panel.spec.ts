// C8a's panel host end to end (C8a execution document, acceptance item 2), run by `pnpm e2e:panel` over the harness
// build. The first case runs the product app, not the harness (`MAWS_HARNESS=0`, since `pnpm e2e:panel` runs under
// MAWS_HARNESS=1 and a launch inherits the runner's environment); the harness cases (M3's persistence and pin cases,
// M4's strip, summary, R7, theme and side-column Terminal cases) run the `#panel` page, over the harness scenario's two
// sessions (ruling O1), so that main's read model knows A and B, accepts their panel keys, and a Terminal tab has a
// directory to start in. The last two cases run the product over a scenario derived from C5's nine-sessions.json.
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import type { PanelChildMetrics, PanelHarnessApi, PanelHarnessTab } from '../src/renderer/src/harness/panel/api';
import { PANEL_CHILD_TAIL } from '../test/support/panel-child-tail';
import { addressed } from './support/address';
import { withNativeClipboard } from './support/clipboard';
import { invoke, launchReady, value } from './support/c7-replay'; // UX wave U1b
import { launchMaws, REPO_ROOT, test, type MawsLaunch } from './support/launch';
import { latencyWait } from './support/latency';
import { END_ROW } from './support/request-keys'; // UX wave U1b
import { sidebarRow } from './support/sidebar';
import { unfoldInfoGroup } from './support/session-info'; // the word cut (T252)
import { CHARTER, otherThemeColours, panelScenario, scratchRepository, SIDEBAR_DRAG } from './support/panel-support';
import type { AppSessionId } from '@shared/graph/ids'; // P4-B3
import { closeScene, launchScene, scratchProject, show, type Scene } from './support/maws-tools'; // P4-B3: the split's float
import { seedTranscript, transcript } from './support/side-replay'; // P4-B3
import {
  cardFold, cardHeading, cardsLine, cardsOver, cardTitles, closeSideTab, hideSurface, mainTabs, moveSideTab, openSurface, sessionCard, sessionCards, showSessionCards,
  sideColumn, sideGroup, sideTab, sideTabNames, surface, surfaceRow, unfoldSessionCard, type CardName,
} from './support/shell';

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

// ---- the #panel harness: persistence and pins under reload and session switch (M3) ----------------------------------------

const HARNESS_ENV = { MAWS_HARNESS: '1', MAWS_SESSION_SOURCE: SCENARIO };

type PanelWindow = { __maws_harness?: { page?: string; panel?: PanelHarnessApi } };
type Method = { [M in keyof PanelHarnessApi]: PanelHarnessApi[M] extends (...args: never[]) => unknown ? M : never }[keyof PanelHarnessApi];
type StubProbe = ReturnType<PanelHarnessApi['stub']>;
interface PanelSession {
  tabs: { id: string; toolId: string; pinned: boolean }[];
  activeTabId: string | null;
}
// What A's or B's digest says of its context, which no session of this page reported by itself: with it, a Context card.
const CONTEXT = { percent: 41, totalTokens: 82_000, maxTokens: 200_000, autoCompactThreshold: null };

// The `#panel` page driven through `window.__maws_harness.panel`, and the profile's layout.json through `layout.get`.
class PanelPage {
  constructor(readonly maws: MawsLaunch) {}

  get page(): Page {
    return this.maws.page;
  }
  get region() {
    return this.page.locator('[data-region="panel"]');
  }
  get stubLine() {
    return this.region.getByTestId('stub-line'); // the selected stub tab's body line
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

  stub<M extends keyof StubProbe>(toolId: string, method: M): Promise<ReturnType<StubProbe[M]>> {
    return this.page.evaluate(
      ([toolId, method]) => ((window as unknown as PanelWindow).__maws_harness!.panel!.stub(toolId)[method] as () => unknown)(),
      [toolId, method] as const,
    ) as Promise<ReturnType<StubProbe[M]>>;
  }

  // M4: the R7 probes, `window.__maws_harness.panel.child`.
  child<M extends keyof PanelHarnessApi['child']>(method: M, ...args: Parameters<PanelHarnessApi['child'][M]>): Promise<Awaited<ReturnType<PanelHarnessApi['child'][M]>>> {
    return this.page.evaluate(
      ([method, args]) => ((window as unknown as PanelWindow).__maws_harness!.panel!.child[method] as (...a: unknown[]) => unknown)(...args),
      [method, args] as const,
    ) as Promise<Awaited<ReturnType<PanelHarnessApi['child'][M]>>>;
  }
  metrics = (): Promise<PanelChildMetrics> => this.child('metrics');

  // M4: the strip and the summary as a reader finds them.
  tab = (id: string) => this.region.locator(`[data-tab-id="${id}"]`);
  get summary() {
    return sessionCards(this.page);
  }
  // UX2: push state lives inside Environment; Sources is embedded in Context rather than a separate panel section, and
  // drawn only while there is a source.
  section = (name: CardName | 'Sources') => (name === 'Sources' ? this.summary.locator('[aria-label="Sources"]') : sessionCard(this.page, name));
  // A quiet card's toggle, whose `aria-expanded` is its fold (`cards.open`).
  fold = (name: 'Environment' | 'Context') => cardFold(this.section(name));
  // The cards of the column by their titles, top to bottom.
  cards = (): Promise<string[]> => cardTitles(this.summary);
  // The window's own size, for a scene about what there is room for.
  async size(width: number, height: number): Promise<void> {
    await this.maws.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows().find((window) => !window.isDestroyed())!.setContentSize(w, h), [width, height] as const);
    await expect.poll(() => this.page.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([width, height]);
  }
  async unfold(...names: ('Environment' | 'Context')[]): Promise<void> {
    for (const name of names) await unfoldSessionCard(this.page, name);
  }
  get changeLine() {
    return this.summary.getByTestId('change-line');
  }
  // The Sources rows, top to bottom: a file row by its path, a web row by its URL, an MCP row by its text. A file row's
  // path is its tip (board ticket 815): its description where the row draws less of it, else the words it draws.
  sources = (): Promise<string[]> =>
    this.section('Sources')
      .locator('li')
      .evaluateAll((items) =>
        items.map((li) => {
          const button = li.querySelector('button');
          if (button === null) return `mcp: ${li.textContent ?? ''}`;
          if (button.title !== '') return button.title;
          const described = (button.getAttribute('aria-describedby') ?? '').split(' ').flatMap((id) => (id === '' ? [] : [document.getElementById(id)?.textContent ?? '']));
          return described.length > 0 ? described.join(' ') : (button.textContent ?? '');
        }),
      );
  tabs = (): Promise<PanelHarnessTab[]> => this.call('tabs');
  ids = async (): Promise<string[]> => (await this.tabs()).map((tab) => tab.id);
  active = async (): Promise<string | null> => (await this.tabs()).find((tab) => tab.active)?.id ?? null;

  // A key of the profile's layout.json as main holds it (every renderer key is written to the file at once).
  layout<T = unknown>(key: string): Promise<T | null> {
    return this.page.evaluate(async (key) => {
      const result = await window.maws.invoke('layout.get', { key: key as 'regions' });
      return result.ok ? (result.value.value as never) : null;
    }, key);
  }
  panelOf = async (id: 'A' | 'B') => this.layout<PanelSession>(`panel.${await addressed(this.page, id)}`);
  // The session the relaunch will show: the one whose space layout.json's `spaces` names (session tabs, Binding 7).
  shownOnDisk = async (): Promise<string | null> => (await this.layout<{ shown: string | null }>('spaces'))?.shown ?? null;

  expectQuietConsole(): void {
    expect(this.maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
  }
}

// One profile across relaunches: `launch()` closes the previous launch, if any, and opens the harness over the same
// `userData`; every launch is cleaned up and the profile removed at the end.
async function withProfile(body: (launch: () => Promise<PanelPage>) => Promise<void>): Promise<void> {
  const launches: MawsLaunch[] = [];
  const launch = async () => {
    const previous = launches.at(-1);
    if (previous) await previous.app.close();
    const maws = await launchMaws({ env: HARNESS_ENV, userData: launches[0]?.userData });
    launches.push(maws);
    return PanelPage.open(maws);
  };
  try {
    await body(launch);
  } finally {
    for (const maws of launches.reverse()) await maws.cleanup(); // the first launch created the profile and removes it
  }
}

test.describe('the #panel harness: persistence and pins', () => {
  test.use({ mawsEnv: HARNESS_ENV });

  test('a pinned tab shows first for every session and unpins into the session’s list', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    expect(await panel.call('session')).toBe(await addressed(panel.page, 'A'));
    // B's own tab, opened before the pin exists, so the pin comes first in B's strip only by the pin rule.
    const own = await panel.call('addTool', 'harness-stub', { appSessionId: 'B', activate: false });
    const stub = await panel.call('addTool', 'harness-stub');
    await panel.call('pin', stub);
    expect(await panel.tabs()).toEqual([expect.objectContaining({ id: stub, pinned: true, active: true })]);
    await expect(panel.stubLine).toContainText(`${stub} · A · pinned · visible`);

    await panel.call('switchSession', 'B');
    // B holds no selection of its own yet (C5's rule), so its strip shows the pin first, then B's own tab, above the
    // summary; selected in B, the same instance's context reads B.
    expect(await panel.ids()).toEqual([stub, own]);
    expect(await panel.tabs()).toEqual([
      expect.objectContaining({ id: stub, pinned: true, active: false }),
      expect.objectContaining({ id: own, pinned: false, active: false }),
    ]);
    await panel.call('selectTab', stub);
    await expect(panel.stubLine).toContainText(`${stub} · B · pinned · visible`);

    await panel.call('pin', stub); // unpinned in B: the tab is B's own from now on, where it stands in the row
    expect(await panel.tabs()).toEqual([
      expect.objectContaining({ id: stub, pinned: false, active: true }),
      expect.objectContaining({ id: own, pinned: false, active: false }),
    ]);
    await expect(panel.stubLine).toContainText(`${stub} · B · unpinned · visible`);
    await panel.call('switchSession', 'A');
    expect(await panel.ids()).toEqual([]);
    expect(await panel.stub('harness-stub', 'instances'), 'one instance per tab throughout').toEqual([own, stub]);

    await expect.poll(() => panel.layout('panel.pinned')).toEqual([]);
    await expect.poll(() => panel.panelOf('B')).toEqual({
      tabs: [stub, own].map((id) => ({ id, toolId: 'harness-stub', pinned: false })),
      activeTabId: stub,
    });
    panel.expectQuietConsole();
  });

  // Session tabs, Binding 6 (X5's activation rule as amended 2026-12-22): a tool opened for a session that is not shown
  // comes into view in that session's space, and the session on screen stays.
  test('addTool targets a session that is not shown, in its space, and brings nothing forward', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    await panel.call('switchSession', 'B');
    const before = await panel.tabs();
    const quiet = await panel.call('addTool', 'harness-stub', { appSessionId: 'A', activate: false });
    expect(await panel.call('session'), 'nothing switched').toBe(await addressed(panel.page, 'B'));
    expect(await panel.tabs(), 'B’s strip is unchanged').toEqual(before);
    await panel.call('switchSession', 'A');
    expect(await panel.tabs()).toEqual([expect.objectContaining({ id: quiet, active: false })]);

    await panel.call('switchSession', 'B');
    const loud = await panel.call('addTool', 'harness-stub', { appSessionId: 'A' });
    expect(await panel.call('session'), 'B stays on screen').toBe(await addressed(panel.page, 'B'));
    expect(await panel.tabs(), 'and its strip is unchanged').toEqual(before);
    await panel.call('switchSession', 'A');
    expect(await panel.active(), 'in view where it was opened').toBe(loud);
    await expect(panel.stubLine).toContainText(`${loud} · A · unpinned · visible`);
    await expect.poll(() => panel.panelOf('A')).toEqual({
      tabs: [quiet, loud].map((id) => ({ id, toolId: 'harness-stub', pinned: false })),
      activeTabId: loud,
    });
    expect(await panel.panelOf('B'), 'B gained no list').toBeNull();
    panel.expectQuietConsole();
  });

  // C11: the single-instance stand-in is `harness-single` now that Session info is C11's real tool on this page
  test('a restored singleton never shown is instantiated before it is re-targeted', async () => {
    await withProfile(async (launch) => {
      let panel = await launch();
      const info = await panel.call('addTool', 'harness-single'); // in A, shown
      await panel.call('switchSession', 'B'); // so B is what the relaunch shows
      await expect.poll(() => panel.panelOf('A')).toEqual({ tabs: [{ id: info, toolId: 'harness-single', pinned: false }], activeTabId: info });
      await expect.poll(() => panel.shownOnDisk()).toBe(await addressed(panel.page, 'B'));
      panel.expectQuietConsole();

      for (const activate of [false, undefined]) {
        panel = await launch();
        expect(await panel.call('session')).toBe(await addressed(panel.page, 'B'));
        const strip = await panel.tabs();
        expect(await panel.stub('harness-single', 'instances'), 'A was never shown: its tab has no instance').toEqual([]);
        const opts = activate === false ? { appSessionId: 'A' as const, activate } : { appSessionId: 'A' as const };
        expect(await panel.call('addTool', 'harness-single', opts), 'the restored tab is re-targeted').toBe(info);
        expect(await panel.stub('harness-single', 'instances')).toEqual([info]);
        expect(await panel.stub('harness-single', 'opens')).toBe(1);
        if (activate === false) {
          expect(await panel.call('session')).toBe(await addressed(panel.page, 'B'));
          expect(await panel.tabs(), 'B’s strip is unchanged').toEqual(strip);
          expect((await panel.panelOf('A'))?.tabs.filter((tab) => tab.toolId === 'harness-single')).toHaveLength(1);
        } else {
          expect(await panel.call('session'), 'B stays on screen').toBe(await addressed(panel.page, 'B'));
          expect(await panel.tabs(), 'B’s strip is unchanged').toEqual(strip);
          await panel.call('switchSession', 'A');
          expect(await panel.active(), 'in view in A').toBe(info);
          await expect(panel.stubLine).toContainText(`${info} · A · unpinned · visible`);
          expect(await panel.stub('harness-single', 'instances'), 'showing A created no second instance').toEqual([info]);
        }
        panel.expectQuietConsole();
      }
    });
  });

  test('closing, unregistering or unpinning a selected pin repairs every session’s selection', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    // A pin selected in A (shown) and in B, with A shown again.
    const selectedInBoth = async (id: string) => {
      await panel.call('selectTab', id);
      await panel.call('switchSession', 'B');
      await panel.call('selectTab', id);
      // On disk before anything else changes B: persistence's 250 ms debounce would otherwise replace this write
      // with the next one, and a later check of panel.B could pass on an older value.
      await expect.poll(async () => (await panel.panelOf('B'))?.activeTabId).toBe(id);
      await panel.call('switchSession', 'A');
    };
    // B's selection after the pin left, in the harness and in layout.json.
    const expectB = async (expected: string | null) => {
      await panel.call('switchSession', 'B');
      const tabs = await panel.tabs();
      expect(await panel.active()).toBe(expected);
      if (expected === null) await expect(panel.summary, 'UX2 resting cards replace the dedicated summary column').toBeVisible();
      else expect(tabs.map((tab) => tab.id), 'never a missing id').toContain(expected);
      await expect.poll(async () => (await panel.panelOf('B'))?.activeTabId ?? null).toBe(expected); // a session with nothing beside it has no list
      await panel.call('switchSession', 'A');
    };

    const first = await panel.call('addTool', 'harness-stub', { pin: true });
    const info = await panel.call('addTool', 'session-info', { pin: true });
    await selectedInBoth(first);
    await test.step('close: B falls to the next pin to the right', async () => {
      expect(await panel.call('closeTab', first)).toBe(true);
      await expectB(info);
    });

    const second = await panel.call('addTool', 'harness-stub', { pin: true }); // the pins: Session info, second
    await selectedInBoth(second);
    await test.step('unpin in A: B falls to the last pin', async () => {
      await panel.call('pin', second);
      expect((await panel.tabs()).find((tab) => tab.id === second)).toMatchObject({ pinned: false }); // A's own tab now
      await expectB(info);
    });

    const third = await panel.call('addTool', 'harness-stub', { pin: true });
    await selectedInBoth(third);
    expect(await panel.call('closeTab', info)).toBe(true); // B is on the third pin, so its selection stays
    await test.step('unregister: with no pin left, B falls to the summary', async () => {
      await panel.stub('harness-stub', 'unregister');
      await expect.poll(() => panel.layout('panel.pinned')).toEqual([]);
      expect(await panel.ids(), 'A’s own stub tab closed too').toEqual([]);
      await expectB(null);
    });
    panel.expectQuietConsole();
  });

  test('pins and session tabs round-trip a relaunch and log tabs do not', async () => {
    // C8b start (a C8a test amended by C8b, ruling O2): the page's `log` stub yields to C8b's real Log, so the instances
    // are read through `agents.instances('log')` and a Log opens in its no-file state (it reads nothing).
    const NO_FILE_LOG = { params: { path: null, title: 'Log' } };
    const logInstances = (panel: PanelPage) =>
      panel.page.evaluate(() => (window as unknown as { __maws_harness: { agents: { instances(toolId: string): string[] } } }).__maws_harness.agents.instances('log'));
    // C8b end
    // Home and back, a switch to B and back, collapse and reopen: the log tabs and their instances stay.
    const roundTrip = async (panel: PanelPage, logs: string[]) => {
      const instances = await logInstances(panel); // C8b: the real Log's instances (O2)
      await panel.call('showSummary');
      await panel.call('selectTab', logs[0]);
      await panel.call('switchSession', 'B');
      await panel.call('switchSession', 'A');
      await panel.call('collapse', true);
      await panel.call('collapse', false);
      expect(await panel.ids()).toEqual(expect.arrayContaining(logs));
      expect(await logInstances(panel)).toEqual(instances); // C8b (O2)
      expect(instances).toEqual(expect.arrayContaining(logs));
    };

    await withProfile(async (launch) => {
      let panel = await launch();
      const pin = await panel.call('addTool', 'harness-stub', { pin: true });
      const info = await panel.call('addTool', 'session-info');
      const logs = [await panel.call('addTool', 'log', NO_FILE_LOG), await panel.call('addTool', 'log', NO_FILE_LOG)]; // C8b (O2)
      await roundTrip(panel, logs);
      // layout.json holds the log refs, so the relaunch has restored ones to drop.
      await expect.poll(async () => (await panel.panelOf('A'))?.tabs.map((tab) => tab.id)).toEqual([info, ...logs]);
      await expect.poll(() => panel.layout('panel.pinned')).toEqual([{ id: pin, toolId: 'harness-stub', pinned: true }]);
      await expect.poll(() => panel.shownOnDisk()).toBe(await addressed(panel.page, 'A'));
      panel.expectQuietConsole();

      panel = await launch();
      expect(await panel.call('session')).toBe(await addressed(panel.page, 'A'));
      expect(await panel.ids(), 'the pin first, A’s Session info back, no log tab').toEqual([pin, info]);
      await expect.poll(async () => (await panel.panelOf('A'))?.tabs.map((tab) => tab.id), 'no log ref left in layout.json').toEqual([info]);
      expect(await panel.layout('panel.pinned')).toEqual([{ id: pin, toolId: 'harness-stub', pinned: true }]);
      const keys = await panel.page.evaluate(async () => {
        const result = await window.maws.invoke('layout.list', undefined);
        return result.ok ? result.value.keys : [];
      });
      test.info().annotations.push({ type: 'layout.json keys after the relaunch', description: [...keys].sort().join(', ') });
      expect(keys).toEqual(expect.arrayContaining(['regions', 'spaces', `space.${await addressed(panel.page, 'A')}`, 'main.tabs', 'panel.pinned', `panel.${await addressed(panel.page, 'A')}`, 'window.main']));
      await panel.call('switchSession', 'B');
      expect((await panel.ids())[0], 'the pin is first in B too, under the same id').toBe(pin);
      await panel.call('switchSession', 'A');

      const fresh = await panel.call('addTool', 'log', NO_FILE_LOG); // opened after the relaunch: an ordinary tab until closed (C8b, O2)
      await roundTrip(panel, [fresh]);
      expect(await panel.ids()).toEqual([pin, info, fresh]);
      panel.expectQuietConsole();
    });
  });

  // Session tabs, Acceptance 8: a tool shown in every session is seen in each space, the home space among them.
  test('with no session shown, the pins are in view and keep their selection', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    const first = await panel.call('addTool', 'harness-stub', { pin: true });
    const second = await panel.call('addTool', 'harness-single', { pin: true }); // C11: a stand-in, not Session info (C11's real tool)
    await panel.call('switchSession', null);
    expect(await panel.call('session')).toBeNull();
    await expect(surfaceRow(panel.page).getByRole('button', { name: 'Terminal', exact: true })).toBeDisabled();
    await expect(surfaceRow(panel.page).getByRole('button', { name: 'Session cards', exact: true })).toBeDisabled();
    expect(await panel.ids()).toEqual([first, second]);
    await expect(surface(panel.page, 'harness-single'), 'the last pin in view, nothing else having been').toBeVisible();

    await panel.call('showSummary'); // UX2: no session means no cards or reserved column; held pins remain selectable.
    await expect(panel.summary).toHaveCount(0);
    await expect.poll(async () => (await panel.region.boundingBox())?.width ?? 0).toBe(0);
    expect(await panel.ids()).toEqual([first, second]);

    await panel.call('selectTab', first);
    await expect(panel.stubLine).toContainText(`${first} · no session · pinned · visible`);
    await panel.call('switchSession', 'A');
    await panel.call('switchSession', null);
    expect(await panel.active()).toBe(first);
    await expect(surface(panel.page, 'harness-stub')).toBeVisible();
    await expect(panel.stubLine).toContainText(`${first} · no session · pinned · visible`);
    panel.expectQuietConsole();
  });
});

// ---- the #panel harness: the strip, the summary, R7 and both themes (M4) --------------------------------------------------

// perf-under-load M19 (Design §7a, DL-53): how long a change waits when its file event is lost. A shown root is re-read
// once a minute on a Mac with no recent miss (SHOWN_RECHECK_MS), plus a sweep's tick, a pass and the diff.
const LOST_EVENT_WAIT_MS = 65_000;
// A miss is recorded 2 s after the timed re-read that found it (the watcher's MISS_GRACE_MS), and written to
// `<profile>/mawsd/git-missed.json` (src/services/git/miss-memory.ts's GIT_MISS_FILE) as soon as it is recorded, so the
// evidence follows a late change line by a few seconds at most
const MISS_EVIDENCE_MS = 5_000;
function missedSince(userData: string, at: number): boolean {
  try {
    const last = (JSON.parse(readFileSync(join(userData, 'mawsd', 'git-missed.json'), 'utf8')) as { lastMissAt?: unknown }).lastMissAt;
    return typeof last === 'number' && last >= at;
  } catch {
    return false;
  }
}

// A scratch repository for the test's body, removed after it.
async function withRepository(body: (repo: ReturnType<typeof scratchRepository>) => Promise<void>): Promise<void> {
  const repo = scratchRepository();
  try {
    await body(repo);
  } finally {
    repo.cleanup();
  }
}

const EXPLORATION_SOURCES = [
  'mcp: docs · searchSource only',
  'https://tanstack.com/virtual/latest/docs/api/virtualizer',
  ...['time', 'copy', 'keys', 'rows', 'reduce', 'derive'].map((name) => `/tmp/maws-synth-exploration-and-web/src/model/${name}.ts`),
]; // the Grep's search scope `src` is no source: C6 lists only file reads
const EDIT_SOURCES = ['src/util/rows.ts', 'src/store.ts', 'src/app.ts'].map((path) => `/tmp/maws-synth-edit-and-receipt/${path}`);

test.describe('the #panel harness: strip, summary, R7 and themes', () => {
  test.use({ mawsEnv: HARNESS_ENV });

  test('the icon row and overflow list registered tools and open their surfaces', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    const pin = await panel.call('addTool', 'harness-stub', { pin: true });
    await panel.call('showSummary');

    // UX2: the primary tools are icons; non-primary registered tools remain reachable through overflow. UX wave U8b (M7):
    // Background tasks is the tool's name (was Background work); the word cut (T152, T153) names it Background, and
    // Subagents Agents. This page registers no Artifacts tool.
    await surfaceRow(panel.page).getByRole('button', { name: 'More surfaces', exact: true }).click();
    await expect(panel.page.getByRole('menuitem')).toHaveText(['Agents', 'Background', 'Tasks', 'Session info', 'Stub']);
    await panel.page.keyboard.press('Escape');
    await openSurface(panel.page, 'Terminal');
    const terminal = (await panel.tabs()).find((tab) => tab.toolId === 'terminal');
    expect(terminal?.id).toMatch(/^terminal:[0-9a-z]{8}$/);
    expect(terminal).toMatchObject({ pinned: false, active: true });
    await expect.poll(() => panel.panelOf('A')).toEqual({ tabs: [{ id: terminal!.id, toolId: 'terminal', pinned: false }], activeTabId: terminal!.id });

    // UX2's overflow replaces "+"; with no session, new tools are disabled but existing global pins stay selectable (O3).
    await panel.call('switchSession', null);
    await expect(surfaceRow(panel.page).getByRole('button', { name: 'Terminal', exact: true })).toBeDisabled();
    expect(await panel.ids()).toEqual([pin]);
    await openSurface(panel.page, 'Stub');
    expect(await panel.active()).toBe(pin);
    await expect(panel.stubLine).toContainText(`${pin} · no session · pinned · visible`);
    panel.expectQuietConsole();
  });

  // C11 start: Session info on the #panel page (C11 execution document, M4 refresh task "Session info on C8a's host").
  // Main holds no engine process for the harness's sessions, so its reads fail quietly and the stores' values show.
  test('Session info renders its sections for the shown session, and asks for a session when none is shown', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    const info = await panel.call('addTool', 'session-info', { pin: true });
    const body = panel.region.locator(`[data-session-info="${await addressed(panel.page, 'A')}"]`);
    // the word cut (T249, T252): each group folds to its head, Permissions open; what is not reported here stands in one line, and its groups are not drawn
    await expect(body.locator('[data-info-unknown]')).toContainText(/cost, hooks, MCP servers/);
    for (const title of ['Engine', 'Model', 'Gateway', 'Permissions']) await expect(body.getByRole('region', { name: title })).toBeVisible();
    await unfoldInfoGroup(body, 'Gateway');
    const route = body.getByRole('term').filter({ hasText: /^Route$/ }).locator('xpath=following-sibling::dd[1]');
    // W2 (C3): the Direct⇄gateway switch is the Route row's action, its button text part of the row's. The word cut
    // (T256): the route alone, "Direct", without the words that repeat it.
    await expect(route, 'A runs direct in the harness scenario').toHaveText('DirectSwitch to gateway…Back to the machine’s own…'); // P5 O7 M9: and back
    await expect(route.getByRole('button', { name: 'Switch to gateway…' })).toBeVisible();
    await panel.call('switchSession', null);
    await panel.call('selectTab', info);
    await expect(panel.region.getByText('Open a session to see its details')).toBeVisible();
    panel.expectQuietConsole();
  });
  // C11 end

  test('state lives outside React across visibility, session switches and pins', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    const stub = await panel.call('addTool', 'harness-stub');
    const counter = panel.region.getByTestId('stub-counter');
    for (let i = 0; i < 3; i += 1) await panel.region.getByRole('button', { name: '+1' }).click();
    await expect(counter).toHaveText('3');

    await test.step('collapse with the region’s hide button, reopen', async () => {
      await panel.page.getByRole('button', { name: 'Hide panel', exact: true }).click();
      await expect(panel.stubLine).toContainText('hidden');
      await panel.page.getByRole('button', { name: 'Show panel' }).click();
      await expect(panel.stubLine).toContainText('visible');
      await expect(counter).toHaveText('3');
    });
    await test.step('switch to B and back', async () => {
      await panel.call('switchSession', 'B');
      await expect(counter).toHaveCount(0); // B shows its summary: the tool is unmounted
      await panel.call('switchSession', 'A');
      await expect(counter).toHaveText('3');
    });
    await test.step('pin and unpin', async () => {
      await panel.call('pin', stub);
      await expect(panel.stubLine).toContainText('· pinned ·');
      await expect(counter).toHaveText('3');
      await panel.call('pin', stub);
      await expect(panel.stubLine).toContainText('· unpinned ·');
      await expect(counter).toHaveText('3');
    });
    expect(await panel.stub('harness-stub', 'counter')).toBe(3);
    expect(await panel.stub('harness-stub', 'instances'), 'one instance throughout').toEqual([stub]);
    panel.expectQuietConsole();
  });

  // The right sidebar's design (2026-12-23), Binding 1: a tab that opens does not take the cards away. With room for a chat
  // of its own width they stand beside the tab, and the Session cards icon moves them between their column and the line over
  // it; with none, the line stands and the icon opens the cards over the tab. The tab stays all the while. UX wave U8b (M2,
  // decision 3): the icon of the tool in view hides the column, and its entry brings the tab back as it was left.
  test('the cards stay with a tool in view, in their column or behind the line over it; the tool’s icon hides the column with its tabs kept, and its entry brings its tab back with its scroll intact', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    await panel.size(1440, 860);
    const stub = await panel.call('addTool', 'harness-stub');
    const scroller = panel.region.getByTestId('stub-scroller');
    await scroller.evaluate((el) => el.scrollTo({ top: 400 }));
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(400);

    const cardsIcon = surfaceRow(panel.page).getByRole('button', { name: 'Session cards', exact: true });
    const icon = surfaceRow(panel.page).getByRole('button', { name: 'Stub', exact: true });
    const line = cardsLine(panel.page);
    const over = cardsOver(panel.page);
    const scrolled = async () => Math.abs((await scroller.evaluate((el) => el.scrollTop)) - 400);

    await test.step('with room for a chat of its own width, the icon moves the cards between their column and the line', async () => {
      await expect(panel.summary, 'the cards beside the tool').toBeVisible();
      await expect(line).toHaveCount(0);
      await expect(cardsIcon).toHaveAttribute('aria-pressed', 'true');
      await cardsIcon.click();
      await expect(line, 'one line over the tool').toBeVisible();
      await expect(panel.summary).toHaveCount(0);
      await expect(cardsIcon).toHaveAttribute('aria-pressed', 'false');
      expect(await scrolled(), 'the tool stays as it was').toBeLessThanOrEqual(1);
      await cardsIcon.click();
      await expect(panel.summary).toBeVisible();
      await expect(line).toHaveCount(0);
    });

    await test.step('with no such room the line stands, and it and the icon open the same cards over the tool', async () => {
      await panel.size(1280, 820);
      await expect(line).toBeVisible();
      await expect(panel.summary).toHaveCount(0);
      await line.click();
      await expect(over).toBeVisible();
      expect(await cardTitles(over)).toEqual(['Now', 'Background', 'Environment']);
      await panel.page.keyboard.press('Escape');
      await expect(over).toHaveCount(0);
      await expect(line, 'Escape gives the keyboard back').toBeFocused();
      await cardsIcon.click();
      await expect(over).toBeVisible();
      await expect(cardsIcon).toHaveAttribute('aria-pressed', 'true');
      await cardsIcon.click();
      await expect(over).toHaveCount(0);
      expect(await scrolled(), 'the tool stays as it was').toBeLessThanOrEqual(1);
      expect(await panel.ids()).toEqual([stub]);
    });

    // A tool in view has its icon in the row (pressed); a click on it hides the column.
    await expect(icon).toHaveAttribute('aria-pressed', 'true');
    await icon.click();
    await expect(sideColumn(panel.page), 'the icon of the tool in view hides the column').toHaveCount(0);
    await expect(panel.summary, 'the cards have the place').toBeVisible();
    await expect(scroller, 'the tool is unmounted').toHaveCount(0);
    expect(await panel.ids(), 'the tabs are kept').toEqual([stub]);
    expect(await panel.active(), 'the tab it showed is remembered while the column is hidden').toBe(stub);
    expect(await panel.stub('harness-stub', 'instances'), 'nothing closed').toEqual([stub]);

    await openSurface(panel.page, 'Stub');
    await expect(scroller).toBeVisible();
    const top = await scroller.evaluate((el) => el.scrollTop);
    expect(Math.abs(top - 400), `scrollTop ${top}`).toBeLessThanOrEqual(1);
    expect(await panel.ids(), 'the one tab of it').toEqual([stub]);
    expect(await panel.stub('harness-stub', 'instances')).toEqual([stub]);
    panel.expectQuietConsole();
  });

  test('the summary has its place when the last tab closes', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    await panel.size(1280, 820); // no room for a chat, the cards and a tab: with one in view, the line over it
    const first = await panel.call('addTool', 'harness-stub');
    const second = await panel.call('addTool', 'harness-stub');
    await panel.tab(second).getByRole('button', { name: 'Close Stub' }).click();
    await expect.poll(() => panel.active(), 'closing the active tab selects the survivor').toBe(first);
    await expect(panel.summary).toHaveCount(0);
    await expect(cardsLine(panel.page)).toHaveCount(1);
    await panel.tab(first).getByRole('button', { name: 'Close Stub' }).click();
    await expect.poll(() => panel.ids()).toEqual([]);
    await expect(panel.summary).toBeVisible();
    await expect(cardsLine(panel.page)).toHaveCount(0);
    await expect(panel.section('Environment')).toBeVisible();
    panel.expectQuietConsole();
  });

  test('a beforeClose veto keeps the tab until the tool confirms', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    const stub = await panel.call('addTool', 'harness-stub');
    await panel.stub('harness-stub', 'vetoNextClose');
    await panel.tab(stub).getByRole('button', { name: 'Close Stub' }).click();
    const veto = panel.region.getByRole('status').filter({ hasText: 'This tab asked to stay open.' });
    await expect(veto).toBeVisible();
    expect(await panel.ids(), 'the veto keeps the tab').toEqual([stub]);
    expect(await panel.stub('harness-stub', 'instances')).toEqual([stub]);

    await veto.getByRole('button', { name: 'Close anyway' }).click();
    await expect.poll(() => panel.ids()).toEqual([]);
    expect(await panel.stub('harness-stub', 'instances'), 'disposed').toEqual([]);
    await expect(panel.summary).toBeVisible();
    panel.expectQuietConsole();
  });

  test('the summary renders from git, the status, the digest and the transcript projection and every row opens its tool', async ({ maws }) => {
    await withRepository(async (repo) => {
      const panel = await PanelPage.open(maws);
      await panel.call('setSession', 'A', { directory: repo.dir });
      await expect(panel.section('Context'), 'nothing reported its context: no card').toHaveCount(0);
      await panel.call('setDigest', 'A', { context: CONTEXT });
      await expect(cardHeading(panel.section('Environment')), 'folded, where it works').toHaveText('This Mac · main');
      await expect(cardHeading(panel.section('Context')), 'folded, how full it is').toHaveText('41% of 200k');
      await panel.unfold('Environment', 'Context');

      await test.step('git, the status and the digest', async () => {
        const environment = panel.section('Environment');
        await expect(environment).toContainText('⎇ main');
        // the word cut (P36): the line is its counts and its files; the untracked count is its tooltip and description
        await expect(panel.changeLine).toHaveText('+1 −0 · 2 files');
        // UX2 embeds push state in Environment.
        // the word cut (P39): the push row draws its marks, the sentence its name and tooltip. This page registers no Source
        // control tool, so the marks are an image named by the sentence (a button only where that tool opens from it)
        await expect(environment.getByRole('img', { name: '1 ahead of origin/main', exact: true })).toHaveText('↑1');
        await expect(environment.getByRole('button', { name: 'Open on GitHub' }), 'a local remote has no GitHub page').toHaveCount(0);
        // UX wave U8b, A8 (l5-code-16): the change line is the card's one way into Review, a control named Open changes
        // whose counts are its description; the branch row has no Review button, and no row names the engine's version.
        await expect(environment.getByRole('button', { name: 'Open changes', exact: true })).toHaveAccessibleDescription('+1 −0 · 2 files 1 untracked');
        await expect(environment.getByRole('button', { name: 'Review', exact: true })).toHaveCount(0);
        await expect(environment).not.toContainText('Claude Code');
        // A6 (O-10): Details… alone under the figures; running work has its own cards, compaction is the composer's.
        const context = panel.section('Context');
        await expect(context.getByRole('button', { name: 'Details…', exact: true })).toBeVisible();
        for (const name of ['Compact…', 'Agents', 'Subagents', 'Background work', 'Background']) await expect(context.getByRole('button', { name, exact: true }), name).toHaveCount(0);
        await expect(context).toContainText('82,000 of 200,000 tokens');
        // With no source to list (A's transcript is empty until one is loaded), Context draws no Sources part and none of its notes.
        await expect(panel.section('Sources')).toHaveCount(0);
        await expect(context).not.toContainText('Open the session to list its sources');
      });

      await test.step('the transcript projection: exploration-and-web', async () => {
        await panel.call('loadTranscript', 'A', 'transcript/exploration-and-web');
        await expect.poll(() => panel.sources(), 'file rows newest first, a web row and an MCP row marked Source only').toEqual(EXPLORATION_SOURCES);
        // A web row opens its URL through layout.openExternal; main's browser call is intercepted, nothing opens.
        await maws.app.evaluate(({ shell }) => {
          const opened: string[] = [];
          (globalThis as { __opened?: string[] }).__opened = opened;
          shell.openExternal = async (url: string) => void opened.push(url);
        });
        await panel.section('Sources').getByRole('button', { name: /tanstack\.com/ }).click();
        await expect.poll(() => maws.app.evaluate(() => (globalThis as { __opened?: string[] }).__opened)).toEqual([EXPLORATION_SOURCES[1]]);
      });

      await test.step('the transcript projection: edit-and-receipt', async () => {
        await panel.call('loadTranscript', 'A', 'transcript/edit-and-receipt');
        await expect.poll(() => panel.sources(), 'the edited paths are file rows').toEqual(EDIT_SOURCES);
      });

      await test.step('every row opens its tool or names the child that brings it', async () => {
        const environment = panel.section('Environment');
        // UX wave U8b (A8): the change line opens Review (C8c's, registered on this page).
        await environment.getByRole('button', { name: 'Open changes', exact: true }).click();
        expect((await panel.tabs()).find((tab) => tab.toolId === 'review'), 'the change line opens Review in A').toMatchObject({ active: true, pinned: false });
        await expect(surface(panel.page, 'review')).toBeVisible();
        await panel.call('showSummary');

        await environment.getByRole('button', { name: 'Session info' }).click(); // the model row
        const info = (await panel.tabs()).find((tab) => tab.toolId === 'session-info');
        expect(info, 'the model row opens Session info in A').toMatchObject({ active: true, pinned: false });
        await panel.call('showSummary');
        await panel.unfold('Context');

        // UX wave U6b-1 (docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, Interfaces §G): a file row
        // opens the file beside A's chat, as every open does: a tab of Files in A's side column, in view, holding the path;
        // the main strip gains no file tab
        await panel.section('Sources').getByRole('button', { name: /src\/util\/rows\.ts/ }).click();
        await expect.poll(async () => (await panel.tabs()).find((tab) => tab.toolId === 'files') ?? null, { message: 'a file row opens a Files tab in A' }).toMatchObject({ active: true, pinned: false });
        const filesTab = (await panel.tabs()).find((tab) => tab.toolId === 'files')!;
        await expect
          .poll(async () => (await panel.layout<{ params?: Record<string, { file?: unknown }> }>('panelTools.params'))?.params?.[filesTab.id]?.file, { message: 'the tab holds the row’s file' })
          .toBe(EDIT_SOURCES[0]);
        await expect(panel.page.locator(`[data-region="panel"] [data-file-viewer][data-path="${EDIT_SOURCES[0]}"]`), 'the file beside the chat').toBeVisible();
        const stored = Object.values((await panel.layout<{ sets: Record<string, { panes: { tabs: { kind: string }[] }[] }> }>('main.tabs'))?.sets ?? {}).flatMap((set) => set.panes.flatMap((pane) => pane.tabs));
        expect(stored.filter((tab) => tab.kind === 'file'), 'no main file tab').toEqual([]);
      });
      panel.expectQuietConsole();
    });
  });

  test('Context’s Sources do not change with transcript disclosure', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    await panel.call('setDigest', 'A', { context: CONTEXT });
    await panel.unfold('Context');
    const read = () => panel.sources();
    const disclose = (how: 'collapseAll' | 'expandAll') =>
      panel.page.evaluate((how) => (window as unknown as PanelWindow).__maws_harness!.panel!.transcript('A')[how](), how);
    const cases = [
      ['transcript/exploration-and-web', EXPLORATION_SOURCES],
      // UX2 removes the digest glyph strip, not the disclosure-independent source projection.
      ['transcript/agents-and-messages', []],
    ] as const;
    for (const [fixture, expected] of cases) {
      await test.step(fixture, async () => {
        await panel.call('loadTranscript', 'A', fixture);
        // C8b start (a C8a test amended by C8b): the Subagents section is C8b's, drawn from the task graph, which reads the
        // loaded transcript's events once the fake agent-work client's wire is bound to it.
        await panel.page.evaluate((fixture) => (window as unknown as { __maws_harness: { agents: { feed(id: 'A', fixture: string): Promise<void> } } }).__maws_harness.agents.feed('A', fixture), fixture);
        // C8b end
        await expect.poll(read).toEqual(expected);
        const before = await read();
        await disclose('collapseAll');
        const collapsed = await read();
        await disclose('expandAll');
        const expanded = await read();
        expect(collapsed, 'every turn collapsed').toEqual(before);
        expect(expanded, 'every turn expanded').toEqual(collapsed);
      });
    }
    // agents-and-messages: the parent has no source of its own, so Context draws no Sources part (UX wave U8b, A6), and
    // the Agents destination is the card for running work and the panel, not a button of Context's.
    await expect(panel.section('Sources')).toHaveCount(0);
    await expect(panel.section('Context')).not.toContainText('No sources yet');
    await expect(panel.section('Context').getByRole('button', { name: 'Agents', exact: true })).toHaveCount(0);
    panel.expectQuietConsole();
  });

  test('a second edit to an already-dirty file updates the change line', async ({ maws }) => {
    // Each edit's change line within a second when its file event arrives; a configured VM lane waits to the ceiling then
    // checks actual guest overlap. perf-under-load M19 (board 951; Design §7a, DL-53): a lost event is found by the timed
    // re-read, which on a Mac with no recent miss reads a shown root once a minute, so the wait goes up to LOST_EVENT_WAIT_MS.
    // An edit seen past its latency bound passes only when mawsd recorded a missed file event after it (missedSince); a
    // slow delivery with no miss still fails its bound.
    test.setTimeout(3 * LOST_EVENT_WAIT_MS); // two edits, each possibly lost, and the setup
    const changeLineWait = latencyWait('change line latency', 1_000);
    await withRepository(async (repo) => {
      const panel = await PanelPage.open(maws);
      await panel.call('setSession', 'A', { directory: repo.dir });
      await panel.unfold('Environment');
      await expect(panel.changeLine).toHaveText('+1 −0 · 2 files'); // the word cut (P36)
      // Two more writes to the same dirty tracked file: its status is unchanged, so only the watcher's size and mtime
      // comparison (the Ask of C4) makes each one a git.changed.
      const latencies: number[] = [];
      for (const lines of [2, 3]) {
        const written = Date.now();
        repo.append(`edit ${lines}`);
        await expect(panel.changeLine).toHaveText(`+${lines} −0 · 2 files`, { timeout: Math.max(changeLineWait.timeout, LOST_EVENT_WAIT_MS) });
        const elapsed = Date.now() - written;
        if (elapsed <= changeLineWait.timeout) changeLineWait.assertElapsed?.(elapsed);
        else {
          // past the bound: waived only when mawsd recorded a miss for it, the timed re-read's own evidence
          const recovered = await expect.poll(() => missedSince(maws.userData, written), { timeout: MISS_EVIDENCE_MS }).toBe(true).then(() => true, () => false);
          expect(recovered, `edit ${lines}: its change line took ${elapsed} ms, past ${changeLineWait.timeout} ms, and mawsd recorded no missed file event for it`).toBe(true);
          test.info().annotations.push({ type: 'change line found by the timed re-read', description: `edit ${lines}: ${elapsed} ms, its file event lost (mawsd recorded the miss)` });
        }
        latencies.push(elapsed);
      }
      test.info().annotations.push({ type: 'change line latency (ms)', description: latencies.join(', ') });
      panel.expectQuietConsole();
    });
  });

  test('a disk-only session marks shells unavailable in its Background surface', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    // UX2 moves the work listing out of a permanent summary section, while preserving the live/disk read boundary. UX wave
    // U8b (M7): the tool is Background tasks (the word cut's T153: Background), its sections by state (`Running N`), a
    // shell a row of its own.
    await openSurface(panel.page, 'Background');
    const running = surface(panel.page, 'background').locator('[data-section="running"]');
    await expect(running.getByRole('button', { name: /^Running \d+$/ })).toBeVisible(); // A: live, its shell and workflow running
    await expect(running).toContainText('pnpm dev');
    await panel.call('switchSession', 'B');
    await openSurface(panel.page, 'Background');
    await expect(surface(panel.page, 'background')).toContainText('Commands and monitors are known only while this session runs');
    // Unknown while offline is not zero: nothing is claimed running for this disk-only session.
    await expect(surface(panel.page, 'background').locator('[data-section="running"]')).toHaveCount(0);
    await expect(surface(panel.page, 'background')).not.toContainText('pnpm dev');
    panel.expectQuietConsole();
  });

  // UX wave U8b, A1 (O-05, UC-9), as the right sidebar's design of 2026-12-23 has it (Binding 2): the outcome first, what runs,
  // then the quiet cards, Environment and Context, both folded at first; a card with nothing in it is not drawn (A's status
  // lists a running shell and workflow; B, disk-only, has nothing running; neither has a broken connector, a pull request
  // or a thing made). A fold is the device's (`cards.open`), the same in every session and after a relaunch. The old key
  // `summary.sections` is left as it was.
  test('the cards stand in their order, one with nothing in it not drawn, Environment and Context folded; a fold is remembered across sessions and a relaunch', async () => {
    await withProfile(async (launch) => {
      let panel = await launch();
      const legacy = { version: 1, collapsed: ['sources'] };
      const saved = await panel.page.evaluate((value) => window.maws.invoke('layout.set', { key: 'summary.sections', value }), legacy);
      expect(saved.ok).toBe(true);
      const folds = async (at: PanelPage) => ({
        environment: await at.fold('Environment').getAttribute('aria-expanded'),
        context: await at.fold('Context').getAttribute('aria-expanded'),
      });
      const reportContext = async (at: PanelPage) => {
        for (const session of ['A', 'B'] as const) await at.call('setDigest', session, { context: CONTEXT });
      };

      await test.step('a first launch: a card for what there is, in order, the quiet ones folded', async () => {
        await expect.poll(() => panel.cards(), 'no context reported yet').toEqual(['Now', 'Background', 'Environment']);
        await reportContext(panel);
        await expect.poll(() => panel.cards()).toEqual(['Now', 'Background', 'Environment', 'Context']);
        await expect(cardHeading(panel.section('Background'))).toHaveText('2 running');
        expect(await folds(panel)).toEqual({ environment: 'false', context: 'false' });
        await panel.call('switchSession', 'B');
        await expect.poll(() => panel.cards(), 'B runs nothing').toEqual(['Now', 'Environment', 'Context']);
        await panel.call('switchSession', 'A');
      });

      await test.step('opening Environment in A, then Context in B and Environment folded there: each holds in the other session', async () => {
        await panel.fold('Environment').click();
        await expect(panel.fold('Environment')).toHaveAttribute('aria-expanded', 'true');
        await expect.poll(() => panel.layout('cards.open')).toEqual({ version: 1, open: ['environment'] });
        await panel.call('switchSession', 'B');
        await expect(panel.fold('Environment'), 'open in B too').toHaveAttribute('aria-expanded', 'true');
        await panel.fold('Context').click();
        await expect(panel.fold('Context')).toHaveAttribute('aria-expanded', 'true');
        await panel.fold('Environment').click();
        await expect.poll(() => panel.layout('cards.open')).toEqual({ version: 1, open: ['context'] });
        await panel.call('switchSession', 'A');
        await expect(panel.fold('Context'), 'open in A too').toHaveAttribute('aria-expanded', 'true');
        expect(await folds(panel)).toEqual({ environment: 'false', context: 'true' });
        panel.expectQuietConsole();
      });

      await test.step('a relaunch keeps both', async () => {
        panel = await launch();
        await reportContext(panel);
        for (const session of ['A', 'B'] as const) {
          await panel.call('switchSession', session);
          await expect(panel.fold('Environment')).toHaveAttribute('aria-expanded', 'false');
          expect(await folds(panel), session).toEqual({ environment: 'false', context: 'true' });
        }
        expect(await panel.layout('summary.sections'), 'the old key is not written').toEqual(legacy);
        panel.expectQuietConsole();
      });
    });
  });

  // R7 (C8 spec *Delegated unknowns*): C6's child transcript, virtualised and following, inside the region at the
  // panel's three widths and maximized, over the derived fixture's first child.
  test('child transcript renders inside the region at 280, 380, 640 and maximized', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    // With the sidebar collapsed this window leaves room for every explicit width plus main's 360px floor. UX wave U8b
    // (M1): 380 is a width like any other, the narrow class's (the child is a narrow tool).
    await panel.call('collapseSidebar', true);
    const verdict: Record<string, unknown>[] = [];
    let open: string | null = null;
    for (const width of [280, 380, 640, 'maximized'] as const) {
      await test.step(`${width}`, async () => {
        if (open) expect(await panel.call('closeTab', open)).toBe(true); // a fresh child over a fresh player
        await panel.call('loadTranscript', 'A', 'events/panel-child', { releaseTo: PANEL_CHILD_TAIL.first });
        open = await panel.call('addTool', 'child');
        // UX2 restores main when there is no selected surface. Size/maximize the real child after opening it, not the
        // empty stack between iterations, whose maximal state would correctly normalize back to docked.
        if (width === 'maximized') await panel.call('maximize', true);
        else await panel.call('setWidth', width);
        await expect.poll(async () => (await panel.metrics()).rows, 'the child’s history').toBeGreaterThan(0);
        if (width === 'maximized') await expect.poll(async () => (await panel.metrics()).regionWidth, 'maximized: wider than the widest side width').toBeGreaterThan(640);
        else await expect.poll(async () => (await panel.metrics()).regionWidth, 'the width set is the width drawn').toBe(width);

        let last: PanelChildMetrics | null = null;
        for (const [i, count] of PANEL_CHILD_TAIL.batches.entries()) {
          expect(await panel.child('release', count), `rows after batch ${i + 1}`).toBe(PANEL_CHILD_TAIL.rows[i]);
          await expect.poll(async () => (await panel.metrics()).lastRowInView, `the end stays in view after batch ${i + 1}`).toBe(true);
          last = await panel.metrics();
          expect(last.clientWidth, 'the slot around the child’s tab panel is found and measured').toBeGreaterThan(0);
          expect(last.following, `following through batch ${i + 1}`).toBe(true);
          expect(last.domRows, 'virtualised: fewer row elements than rows').toBeLessThan(last.rows);
          expect(last.domRows, 'within the visible rows plus twice the overscan').toBeLessThanOrEqual(last.visibleRows + 2 * last.overscan);
          expect(last.scrollWidth, 'no horizontal overflow in the slot').toBe(last.clientWidth);
          expect(last.overflowX, 'nor in the tab panel or the list').toBe(0);
        }
        // UX wave U1b: a request makes no row of its own. The child's Bash call waits on the fixture's own permission
        // request, which the page lists in A's attention list as main would (nothing answers `attention.list` here):
        // the child's transcript, keyed under A, then places it at its end and its call's row says it waits.
        expect(last!.pendingRequests, 'no request listed yet: no end row').toBe(0);
        expect(await panel.child('raisePending'), 'the fixture’s one pending request, listed').toBe(1);
        await expect.poll(async () => (await panel.metrics()).pendingRequests, 'the child’s end row, for its agent’s request').toBe(1);
        await expect(panel.region.getByText('Waiting for your approval: run the unit tests').first(), 'the call’s row, or its run’s line, says it waits').toBeVisible();
        // the end row is the view's own (the model's rows, which `lastRowInView` indexes, hold none): read its box
        // against its scroller's
        const endRowInView = () =>
          panel.region.locator('[data-row-id="request-end"]').evaluateAll((rows) =>
            rows.length === 1 &&
            rows.every((row) => {
              const scroller = row.closest('[data-transcript-scroller]');
              if (scroller === null) return false;
              const view = scroller.getBoundingClientRect();
              const box = row.getBoundingClientRect();
              return box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
            }),
          );
        await expect.poll(endRowInView, 'the end row stands inside the child’s viewport').toBe(true);
        await expect.poll(async () => (await panel.metrics()).lastRowInView, 'and the last model row above it too').toBe(true);

        await panel.child('expandAll');
        await expect.poll(async () => (await panel.metrics()).lastRowInView, 'expandAll leaves the end in view').toBe(true);
        await expect.poll(endRowInView, 'and the end row').toBe(true);
        const settled = await panel.metrics();
        expect(settled.overflowX).toBe(0);
        verdict.push({ width, ...settled });
        if (width === 'maximized') await panel.call('maximize', false);
      });
    }
    const windowWidth = await panel.page.evaluate(() => window.innerWidth);
    test.info().annotations.push({ type: 'R7 metrics', description: JSON.stringify({ windowWidth, verdict }) });
    panel.expectQuietConsole();
  });

  test('both themes use tokens only', async ({ maws }) => {
    await withRepository(async (repo) => {
      const { page } = maws;
      // A placeholder tab (a ref whose tool is not registered) in B's list, written before the page hydrates it.
      // C8c (a C8a test amended by C8c): C8b's Subagents, since Review is registered now.
      // C8b (a C8a test amended by C8b): the page registers every P0 tool now, so the placeholder is a tool outside the
      // P0 table (§16's topology view), which the host names as not available.
      await page.waitForFunction(() => (window as unknown as { maws?: unknown }).maws !== undefined);
      await page.evaluate(async (key) => {
        const value = { tabs: [{ id: 'topology:placeholder', toolId: 'topology', pinned: false }], activeTabId: null }; // C8b
        const result = await window.maws.invoke('layout.set', { key, value });
        if (!result.ok) throw new Error(result.error.message);
      }, `panel.${await addressed(page, 'B')}`);
      await page.reload();
      const panel = await PanelPage.open(maws);
      await panel.call('setSession', 'A', { directory: repo.dir });
      await panel.call('setDigest', 'A', { context: CONTEXT });
      await panel.unfold('Environment', 'Context');
      await panel.call('loadTranscript', 'A', 'transcript/exploration-and-web');
      const pin = await panel.call('addTool', 'harness-stub', { pin: true });
      const own = await panel.call('addTool', 'harness-stub');
      expect(await panel.ids()).toEqual([pin, own]);

      const scan = async (theme: 'light' | 'dark') => {
        await panel.call('setTheme', theme);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        const views: [string, () => Promise<void>][] = [
          [
            'the summary at rest under a pinned and an unpinned tab',
            async () => {
              await panel.call('switchSession', 'A');
              await panel.call('showSummary');
              await panel.unfold('Environment', 'Context');
              await expect(panel.changeLine).toHaveText('+1 −0 · 2 files'); // the word cut (P36)
              await expect.poll(() => panel.sources()).toEqual(EXPLORATION_SOURCES);
            },
          ],
          [
            'the "+" menu',
            async () => {
              await surfaceRow(page).getByRole('button', { name: 'More surfaces', exact: true }).click();
              await expect(page.getByRole('menuitem', { name: 'Session info', exact: true })).toBeVisible();
            },
          ],
          [
            'a veto line',
            async () => {
              await page.keyboard.press('Escape');
              await expect(page.getByRole('menu')).toHaveCount(0);
              await panel.call('selectTab', own);
              await panel.stub('harness-stub', 'vetoNextClose');
              expect(await panel.call('closeTab', own)).toBe(false);
              await expect(panel.region.getByRole('status').filter({ hasText: 'This tab asked to stay open.' })).toBeVisible();
            },
          ],
          [
            'a placeholder tab',
            async () => {
              await panel.call('switchSession', 'B');
              await panel.call('selectTab', 'topology:placeholder'); // Restored unavailable tools have no registered icon.
              await expect(panel.region.getByRole('tabpanel')).toContainText('topology is not available'); // C8b
            },
          ],
        ];
        for (const [view, show] of views) {
          await show();
          expect(await otherThemeColours(page), `${theme}: ${view}`).toEqual([]);
        }
      };
      await scan('dark');
      await scan('light');
      panel.expectQuietConsole();
    });
  });

  // M1's review: since the stand-in fold the terminal e2e runs maximized (its line assertions assume the window's
  // width), so this case runs a Terminal at the product's default side-column width.
  test('a Terminal tab works at the default side-column width', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    const { page, app } = maws;
    // As in R7: with the page's sidebar collapsed, C5's clamp cannot narrow the panel in a small window, so the default
    // width and the 640 px refit below render as set.
    await panel.call('collapseSidebar', true);
    // UX2: no tool means no column. UX wave U8b (Addendum 6, the owner's answer): a terminal opens wide, like Review, at
    // 60 % of the room right of the sidebar (collapsed here, so the window's width).
    expect((await panel.region.boundingBox())!.width).toBe(0);
    await openSurface(page, 'Terminal');
    const defaultWidth = (await panel.region.boundingBox())!.width;
    const room = await page.evaluate(() => innerWidth);
    expect(defaultWidth).toBe(Math.round(room * 0.6));
    await expect.poll(async () => (await panel.tabs()).find((t) => t.toolId === 'terminal')?.terminalId ?? null).not.toBeNull();
    const id = (await panel.tabs()).find((t) => t.toolId === 'terminal')!.terminalId!;

    type Probe = { cols: number; rows: number; line(row: number): string; lineCount(): number };
    type Terminals = { probe(id: string): Probe | null; type(id: string, data: string): Promise<void> };
    type TerminalWindow = { __maws_harness: { terminals: Terminals } };
    const type = (data: string) => page.evaluate(([id, data]) => (window as unknown as TerminalWindow).__maws_harness.terminals.type(id, data), [id, data] as const);
    const lines = () =>
      page.evaluate((id) => {
        const probe = (window as unknown as TerminalWindow).__maws_harness.terminals.probe(id);
        return probe ? Array.from({ length: probe.lineCount() }, (_, i) => probe.line(i).trimEnd()) : [];
      }, id);
    const cols = () => page.evaluate((id) => (window as unknown as TerminalWindow).__maws_harness.terminals.probe(id)?.cols ?? 0, id);
    const hasLine = async (text: string) => (await lines()).some((line) => line.trim() === text);
    await expect.poll(async () => (await lines()).some((line) => line.trim() !== ''), { timeout: 15_000, message: 'a prompt' }).toBe(true);

    const side = await cols();
    const screen = page.locator(`[data-terminal-id="${id}"] .xterm-screen`);
    const drawn = (await screen.boundingBox())!.width;
    expect(drawn, 'the terminal fits the content-sized side column').toBeLessThanOrEqual(defaultWidth);
    expect(side, 'fitted to the side column, not the window').toBeLessThan(Math.floor(room / (drawn / side)));
    expect(side).toBeGreaterThan(20);
    test.info().annotations.push({ type: `columns at ${defaultWidth} px`, description: String(side) });

    // A command typed through the pty runs; a line wider than the column wraps onto the next row.
    await type(`printf '%s\\n' "SIDE-$((6*7))"\r`);
    await expect.poll(() => hasLine('SIDE-42')).toBe(true);
    await type(`printf '%s\\n' "$(printf 'w%.0s' $(seq 1 ${side + 5}))"\r`);
    await expect
      .poll(async () => {
        const all = await lines();
        const at = all.findIndex((line) => line === 'w'.repeat(side));
        return at >= 0 && all[at + 1]?.trim() === 'w'.repeat(5);
      }, { message: 'the wide line wraps at the column’s width' })
      .toBe(true);

    // ⌘V at this width: the pasted command runs. The prompt and the command may wrap across rows here (the reason the
    // terminal e2e maximizes), so the echo is looked for in the rows joined. The paste goes through the Mac's one
    // pasteboard, which nothing else may write meanwhile; what it held before is written back unless something else has
    // copied since (support/clipboard.ts).
    const joined = () =>
      page.evaluate((id) => {
        const probe = (window as unknown as TerminalWindow).__maws_harness.terminals.probe(id);
        return probe ? Array.from({ length: probe.lineCount() }, (_, i) => probe.line(i).padEnd(probe.cols)).join('') : '';
      }, id);
    await withNativeClipboard(app, ['echo PASTED-$((6*7))'], async () => {
      await app.evaluate(({ clipboard }) => clipboard.writeText('echo PASTED-$((6*7))'));
      await screen.click();
      await page.keyboard.press('Meta+KeyV');
      await expect.poll(async () => (await joined()).includes('echo PASTED-$((6*7))')).toBe(true);
    });
    await type('\r');
    await expect.poll(() => hasLine('PASTED-42')).toBe(true);

    // Narrower, then wider than the default: the terminal refits at each width. UX wave U8b (Addendum 6): the default is
    // the wide automatic width, past every width the harness sets, so the column's own bar takes it to its maximum (End).
    await panel.call('setWidth', 280);
    await expect.poll(cols, 'refits narrower').toBeLessThan(side);
    await panel.region.getByRole('separator', { name: 'Resize right panel', exact: true }).focus();
    await page.keyboard.press('End');
    await expect.poll(cols, 'and wider, past its default').toBeGreaterThan(side);
    const sideways = await panel.region.evaluate((region) =>
      Array.from(region.querySelectorAll<HTMLElement>('*'))
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && ['auto', 'scroll'].includes(getComputedStyle(el).overflowX) && !el.closest('[role="tablist"]'))
        .map((el) => el.className),
    );
    expect(sideways, 'nothing in the region scrolls sideways').toEqual([]);
    panel.expectQuietConsole();
  });
});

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
    await withScenario(async (maws, panel) => {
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
    });
  });

  test('registered tools remain reachable through cards, primary icons and overflow', async () => {
    await withScenario(async (maws) => {
      const { page } = maws;
      await (await sidebarRow(page, CHARTER)).click();
      const environment = await unfoldSessionCard(page, 'Environment');
      await expect(environment).toContainText('⎇ main');
      // UX wave U8b (A8): Review is reached by the change line, Open changes; the branch row holds no button.
      for (const name of ['Open changes', 'Files', 'Session info']) await expect(environment.getByRole('button', { name, exact: true })).toBeEnabled();
      await expect(environment.getByRole('button', { name: 'Review', exact: true })).toHaveCount(0);
      // A6: Context has Details… alone; running work has its own cards and the agents' panels their icons and menu entries.
      const context = await unfoldSessionCard(page, 'Context');
      await expect(context.getByRole('button', { name: 'Details…', exact: true })).toBeVisible();
      for (const name of ['Compact…', 'Agents', 'Subagents', 'Background work', 'Background']) await expect(context.getByRole('button', { name, exact: true }), name).toHaveCount(0);
      for (const name of ['Terminal', 'Review', 'Files', 'Browser']) await expect(surfaceRow(page).getByRole('button', { name, exact: true })).toBeEnabled();
      await surfaceRow(page).getByRole('button', { name: 'More surfaces', exact: true }).click();
      // UX2: non-primary tools and the Session actions submenu share one More menu; Log is internal. UX wave U8b: Artifacts
      // is an entry of it like any tool (A3), and Background tasks is the tool's name (M7; the word cut's T152 and T153:
      // Agents and Background). The question sheet's C3 M4 (S12): the session's Sheet is offered here like any tool, and so
      // is Peers (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §6).
      // The sidebar's pages stand after them, the task board's while it is on.
      expect((await page.getByRole('menuitem').allTextContents()).filter((name) => name !== 'Tasks for you').sort()).toEqual(['Agents', 'Peers', 'Background', 'Session info', 'Tasks', 'Source control', 'Side', 'Artifacts', 'Sheet', 'Session actions', 'Projects', 'Pull requests', 'All artifacts', 'Customize'].sort());
      await page.keyboard.press('Escape');
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    });
  });

  // UX wave U6b-4a (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4a-open-in.md, A1, A2): "Open in" in the title bar's
  // Session actions and in the session row's menu lists the apps found (the seam's Zed and VS Code), then Terminal and
  // Finder; a row hands the session's working folder, by the real path the daemon admits, to the app (the open log's line).
  test('Open in, in the title bar and in a session row’s menu, hands the working folder to the app chosen', async () => {
    const logs = mkdtempSync(join(tmpdir(), 'maws-open-in-'));
    const log = join(logs, 'open.log');
    const logged = () => readFileSync(log, { encoding: 'utf8', flag: 'a+' });
    try {
      await withScenario(
        async (maws, _panel, repo) => {
          const { page } = maws;
          const row = await sidebarRow(page, CHARTER);
          await row.click();
          await surfaceRow(page).getByRole('button', { name: 'More surfaces', exact: true }).click();
          await page.getByRole('menuitem', { name: 'Session actions', exact: true }).click();
          await page.getByRole('menuitem', { name: 'Open in', exact: true }).click();
          const apps = page.getByRole('menu').filter({ has: page.getByRole('menuitem', { name: 'Finder', exact: true }) });
          await expect(apps.getByRole('menuitem')).toHaveText(['VS Code', 'Zed', 'Terminal', 'Finder']);
          await apps.getByRole('menuitem', { name: 'VS Code', exact: true }).click();
          await expect.poll(logged).toBe(`open-in vscode ${repo}\n`);
          await expect(page.getByRole('menu')).toHaveCount(0);

          await row.click({ button: 'right' });
          await page.getByRole('menuitem', { name: 'Open in', exact: true }).click();
          await page.getByRole('menuitem', { name: 'Finder', exact: true }).click();
          await expect.poll(logged).toBe(`open-in vscode ${repo}\nopen-in finder ${repo}\n`);
          expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
        },
        { filesFor: CHARTER, env: { MAWS_E2E_OPEN_LOG: log, MAWS_E2E_OPEN_IN_APPS: 'zed,vscode' } },
      );
    } finally {
      rmSync(logs, { recursive: true, force: true });
    }
  });

  // UX wave U8b, A3 (O-05): Artifacts is no card. The title bar's three-dot menu lists it; it opens the session's artifact
  // list beside the chat as a tab like any other; "Pin to toolbar" in its context menu makes it an icon of the row.
  test('Artifacts is an entry of More surfaces: it opens the session’s artifact list beside the chat, and Pin to toolbar makes it an icon', async () => {
    await withScenario(async (maws) => {
      const { page } = maws;
      await (await sidebarRow(page, CHARTER)).click();
      const cards = await showSessionCards(page);
      await expect(cards.getByRole('region', { name: 'Environment', exact: true })).toBeVisible();
      await expect(cards.getByRole('region', { name: 'Artifacts', exact: true }), 'no Artifacts card').toHaveCount(0);
      const icon = surfaceRow(page).getByRole('button', { name: 'Artifacts', exact: true });
      await expect(icon, 'not an icon until it is pinned or in view').toHaveCount(0);

      await surfaceRow(page).getByRole('button', { name: 'More surfaces', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Artifacts', exact: true }).click();
      await expect(surface(page, 'artifacts')).toBeVisible();
      await expect(page.locator('[data-region="panel"] [data-surface]'), 'the one tool in view').toHaveCount(1);
      await expect(sideTab(sideColumn(page), 'Artifacts')).toHaveAttribute('aria-selected', 'true');

      await hideSurface(page, 'Artifacts');
      await expect(icon, 'hidden and not pinned: no icon').toHaveCount(0);
      await surfaceRow(page).getByRole('button', { name: 'More surfaces', exact: true }).click();
      const entry = page.getByRole('menuitem', { name: 'Artifacts', exact: true });
      await entry.focus();
      await entry.press('Shift+F10');
      await page.getByRole('menuitem', { name: 'Pin to toolbar', exact: true }).click();
      await expect(icon, 'pinned to the toolbar').toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);

      await icon.click();
      await expect(surface(page, 'artifacts'), 'its icon brings its tab back').toBeVisible();
      await expect(sideColumn(page).locator('[data-side-strip]').getByRole('tab', { name: 'Artifacts', exact: true }), 'one tab of it').toHaveCount(1);
      await expect(icon).toHaveAttribute('aria-pressed', 'true');
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    });
  });
});

// ---- P3-G: the floating session card (the P3-G execution document, M1; acceptance 1 to 5 and 7) ----------------------------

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
    await withScenario(async (maws, panel) => {
      const { page, app } = maws;
      const usageId = await addressed(page, USAGE_ID); // the page's composer and Session info name the session's address
      const main = page.locator('[data-region="main"]');
      const card = panel.getByRole('region', { name: 'Session card' });
      // UX wave U10b (O-43, §F.4): Close leaves the bar, the composer's box alone with Open conversation and Hide chat
      const bar = panel.getByRole('region', { name: 'Chat' });
      const openConversation = bar.getByRole('button', { name: 'Open conversation' });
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

      await test.step('acceptance 7: over a DOM tool the card floats 16 px from the panel’s right and bottom edges', async () => {
        // UX wave U8b (M2): Session info comes into view in place of Files (still a tab), so one tool is behind the card.
        await openSurface(page, 'Session info');
        await expect(surface(page, 'files')).toHaveCount(0);
        await expect(panel.locator(`[data-session-info="${usageId}"]`)).toBeVisible();
        await expect(card).toBeVisible();
        // P4-B3 (parent Decision Log 15.7): the card sits at the panel body's bottom right (it sat at the bottom left)
        const near = async () => {
          const [region, box] = [(await panel.boundingBox())!, (await card.boundingBox())!];
          return { right: Math.round(region.x + region.width - (box.x + box.width)), bottom: Math.round(region.y + region.height - (box.y + box.height)) };
        };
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
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    }, { filesFor: USAGE });
  });

  // The whole-branch review: at its minimum size the card's body scrolls (a person's wheel, not a programmatic scroll,
  // which would also move the clipping frame), so every control of the request and the composer can be brought into the
  // card's visible rect; the header stays in place. UX wave U1b: the request no longer takes the composer's place; it is
  // the card at the end of the card's transcript, which follows its end, so its buttons stand at the transcript's foot
  // above the composer. The controls are reached by the body's scroll in two positions, not at once: the composer at
  // its foot, the request's buttons at its top.
  test('at its minimum size the card’s body scrolls to its request’s controls at the transcript’s end and the composer', async () => {
    await withScenario(async (maws, panel) => {
      const { page, app } = maws;
      const card = panel.getByRole('region', { name: 'Session card' });
      const body = card.locator('[data-pane="card"]');
      const request = card.getByRole('group', { name: 'Approval needed' });

      await (await sidebarRow(page, SIDEBAR_DRAG)).click(); // its permission is pending in nine-sessions.json
      await openSurface(page, 'Files'); // UX2: floating must have a real surface behind the card.
      await menu(app, 'panel.float');
      await expect(request.getByTestId('request-input')).toHaveText('git log --oneline');
      const handle = card.locator('[data-card-resize="top-left"]'); // P4-B3: the corner mirrored with the card
      await dragBy(page, handle, 2000, 2000);
      const frame = (await card.boundingBox())!;
      expect([Math.round(frame.width), Math.round(frame.height)], 'the card at its minimum').toEqual([360, 240]);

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
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    });
  });

  // UX wave U1b, the branch review (2026-11-15 UTC): the card's transcript keeps its 200 px floor while the session has a
  // request waiting that the transcript draws, in its call's row as well as at its end. A question the engine asked (C3's
  // round trip, replayed and held at its request, its previews dropped) stands in its call's row; at the card's minimum
  // size, with a draft of several lines making the composer tall, the body scrolls to the question's controls, reached
  // as the scene above reaches the prompt's.
  test('at its minimum size, with a question waiting in its call’s row and a draft of several lines, the card’s body scrolls to the question’s controls', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-u1b-floor-')));
    const repo = join(root, 'repo');
    const config = join(root, 'claude-config');
    const title = 'A question beside a long draft';
    mkdirSync(join(repo, 'src'), { recursive: true });
    const project = join(config, 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(project, { recursive: true });
    const engineId = randomUUID();
    const first = { parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: title }, uuid: randomUUID(), timestamp: '2026-11-15T10:00:00.000Z', cwd: repo, sessionId: engineId, version: '2.1.283' };
    writeFileSync(join(project, `${engineId}.jsonl`), `${JSON.stringify(first)}\n`);
    // the question round trip with its options' previews dropped, as e2e:requests replays it
    const journal = join(root, 'question-without-previews.jsonl');
    const recorded = readFileSync(join(REPO_ROOT, 'spikes/protocol-probe/fixtures/question-roundtrip.jsonl'), 'utf8').trim().split('\n');
    writeFileSync(journal, recorded.map((line) => JSON.stringify(JSON.parse(line, (key, field) => (key === 'preview' ? undefined : field)))).join('\n') + '\n');
    const prompt = recorded.map((line) => JSON.parse(line) as { direction: string; frame: { type: string; message?: { content: string } } }).find((row) => row.direction === 'out' && row.frame.type === 'user')!.frame.message!.content;
    const maws = await launchMaws({ env: { MAWS_HARNESS: '0', MAWS_ENGINE_REPLAY: '1', CLAUDE_CONFIG_DIR: config } });
    try {
      const { page, app } = maws;
      let id = '';
      await expect
        .poll(async () => {
          id = value(await invoke(page, 'session.list', {})).sessions.find((record) => record.engineSessionId === engineId)?.appId ?? '';
          return id;
        }, { message: 'the session is discovered' })
        .not.toBe('');
      await (await sidebarRow(page, { appSessionId: id })).click();
      const left = page.locator('[data-region="main"] [data-pane="0"]');
      await expect(left.locator(`[data-composer="${await addressed(page, id)}"]`)).toBeVisible();
      await launchReady(page, id, journal, { cwd: repo });
      await left.getByRole('textbox', { name: 'Message' }).click();
      await page.keyboard.type(prompt);
      await page.keyboard.press('Enter');
      await expect(left.locator('.transcript-row[data-kind="question"]').getByRole('group', { name: 'Question' }), 'the question’s form in its call’s row').toBeVisible({ timeout: 20_000 });

      const card = page.locator('[data-region="panel"]').getByRole('region', { name: 'Session card' });
      const body = card.locator('[data-pane="card"]');
      const form = card.locator('.transcript-row[data-kind="question"] [data-waiting-form]');
      await openSurface(page, 'Files'); // UX2: floating must have a real surface behind the card
      await menu(app, 'panel.float');
      await expect(form.getByRole('group', { name: 'Question' }), 'the form in the card’s transcript, in its row').toBeVisible();
      await expect(card.locator('[data-request-end]'), 'nothing at the end').toHaveCount(0);
      const handle = card.locator('[data-card-resize="top-left"]');
      await dragBy(page, handle, 2000, 2000);
      const frame = (await card.boundingBox())!;
      expect([Math.round(frame.width), Math.round(frame.height)], 'the card at its minimum').toEqual([360, 240]);

      // a draft of several lines, so the composer takes most of the card's height
      await card.getByRole('textbox', { name: 'Message' }).click();
      for (const [k, line] of ['First line of a longer note', 'a second line', 'a third line', 'and a fourth'].entries()) {
        if (k > 0) await page.keyboard.press('Shift+Enter');
        await page.keyboard.type(line);
      }
      const transcriptHeight = () => card.locator('[data-transcript-scroller]').evaluate((element) => element.getBoundingClientRect().height);
      await expect.poll(transcriptHeight, { message: 'the transcript keeps its floor beside the tall composer' }).toBeGreaterThanOrEqual(199);
      expect(await body.evaluate((element) => element.scrollHeight > element.clientHeight), 'the body scrolls').toBe(true);

      // The question's controls, reached by the body's scroll: back to its top with the wheel over the composer's
      // toolbar, which is no scroller of its own. Each one's centre is inside the body's rect and is what a click there
      // would reach (the scene above's measure).
      const box = (await body.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 2000);
      // The first wheel's scroll lands before the toolbar's place is read (the scene above's wait). This scene's first
      // run on a Mac read the place at once: a wheel is not awaited, so the toolbar can still be below the card's edge,
      // the second wheel then meets nothing of the card, and the body stays at its foot with the question's controls
      // above its top. The toolbar's centre is asserted inside the body's rect, so a lost wheel fails here by name.
      const composerBottom = async () => {
        const composer = (await card.locator('section[data-composer]').boundingBox())!;
        return composer.y + composer.height;
      };
      await expect.poll(composerBottom, { message: 'the composer’s bottom inside the card' }).toBeLessThanOrEqual(box.y + box.height + 1);
      const toolbar = (await card.getByRole('toolbar', { name: 'Composer tools' }).boundingBox())!;
      const [toolbarX, toolbarY] = [toolbar.x + toolbar.width / 2, toolbar.y + toolbar.height / 2];
      const insideBody = toolbarX > box.x && toolbarX < box.x + box.width && toolbarY > box.y && toolbarY < box.y + box.height;
      expect(insideBody, `the toolbar’s centre (${Math.round(toolbarX)}, ${Math.round(toolbarY)}) inside the body’s rect (x ${Math.round(box.x)} to ${Math.round(box.x + box.width)}, y ${Math.round(box.y)} to ${Math.round(box.y + box.height)})`).toBe(true);
      await page.mouse.move(toolbarX, toolbarY);
      await page.mouse.wheel(0, -2000);
      const reachable = () =>
        card.evaluate((cardElement) => {
          const view = cardElement.querySelector('[data-pane="card"]')!.getBoundingClientRect();
          return Array.from(cardElement.querySelectorAll<HTMLElement>('[data-waiting-form] button'))
            .filter((element) => ['Dismiss', 'Skip', 'Next', 'Submit'].includes(element.textContent?.trim() ?? ''))
            .map((element) => {
              const r = element.getBoundingClientRect();
              const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
              const inside = x > view.left && x < view.right && y > view.top && y < view.bottom;
              return `${element.textContent?.trim()}: ${inside && element.contains(document.elementFromPoint(x, y))}`;
            });
        });
      // Where the controls stand against the body's rect, printed and kept with the result whether the poll passes or
      // not (the architect's ruling on this scene's first Mac run: the reading rests on a measurement).
      const placed = () =>
        card.evaluate((cardElement) => {
          const pane = cardElement.querySelector<HTMLElement>('[data-pane="card"]')!;
          const view = pane.getBoundingClientRect();
          const controls = Array.from(cardElement.querySelectorAll<HTMLElement>('[data-waiting-form] button'))
            .filter((element) => ['Dismiss', 'Skip', 'Next', 'Submit'].includes(element.textContent?.trim() ?? ''))
            .map((element) => {
              const r = element.getBoundingClientRect();
              return `${element.textContent?.trim()} x ${Math.round(r.left)} to ${Math.round(r.right)}, y ${Math.round(r.top)} to ${Math.round(r.bottom)}`;
            });
          return `window ${window.innerWidth} x ${window.innerHeight}; body x ${Math.round(view.left)} to ${Math.round(view.right)}, y ${Math.round(view.top)} to ${Math.round(view.bottom)}, scrolled ${Math.round(pane.scrollTop)} of ${pane.scrollHeight - pane.clientHeight}; ${controls.join('; ')}`;
        });
      try {
        await expect.poll(reachable, { message: 'the question’s controls in the card’s visible rect' }).toEqual(['Dismiss: true', 'Skip: true', 'Next: true']);
      } finally {
        const where = await placed();
        test.info().annotations.push({ type: 'the question’s controls against the card’s body', description: where });
        console.log(`[panel floor] ${where}`);
      }
      expect(await card.evaluate((element) => element.scrollTop), 'the card itself never scrolls').toBe(0);
      // The card's header, by its level and not by the seeded title: this scene launches fresh under replay, so the
      // index rebinds the selected session to the launch's own engine id, as it does at /clear, and the session reads
      // "New chat" while the seeded transcript stays a row of its own (a person's resume keeps the id and the title).
      await expect(card.getByRole('heading', { level: 2 }), 'the card’s header stays in place').toBeInViewport();
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    } finally {
      await maws.cleanup();
      rmSync(root, { recursive: true, force: true });
    }
  });

  // UX wave U1b (acceptance 10): a closed card's compact composer shows no transcript, so it says how many requests of its
  // session wait, in one line above itself; a click opens the card and puts the keyboard on the oldest of them, here the
  // prompt at its transcript's end. Answered, the request waits nowhere and the line goes. The session's permission is
  // pending in nine-sessions.json from the start, so floating the panel shows the card open and closing it keeps it
  // closed (the raise opens a closed card for a request no list held before, never for one it already held).
  test('a closed card’s compact composer reads Waiting for you N while N requests wait, and its click opens the card on the request', async () => {
    await withScenario(async (maws, panel) => {
      const { page, app } = maws;
      const card = panel.getByRole('region', { name: 'Session card' });
      const compact = panel.getByRole('region', { name: 'Chat' });
      const waitingLine = compact.getByRole('button', { name: /^Waiting for you \d+ requests?$/ }); // the word cut (N113): the count named by its meaning

      await (await sidebarRow(page, SIDEBAR_DRAG)).click();
      await openSurface(page, 'Files'); // UX2: floating must have a real surface behind the card
      await menu(app, 'panel.float');
      await expect(card.getByRole('group', { name: 'Approval needed' }), 'the card open, its request at its transcript’s end').toBeVisible();
      await expect(card.getByRole('button', { name: /^Waiting for you/ }), 'an open card shows its transcript, and no count').toHaveCount(0);

      await card.getByRole('button', { name: 'Close session card' }).click();
      await expect(card).toHaveCount(0);
      await expect(waitingLine).toHaveText('Waiting for you 1');
      await expect(waitingLine).toHaveAccessibleName('Waiting for you 1 request');
      await expect(waitingLine).toHaveAttribute('data-waiting-count', '1');
      await expect(compact.locator('[data-request-card]'), 'the compact composer draws no request').toHaveCount(0);

      await waitingLine.click();
      await expect(card).toBeVisible();
      await expect(compact).toHaveCount(0);
      const request = card.locator('[data-request-end]').getByRole('group', { name: 'Approval needed' });
      await expect(request).toBeVisible();
      await expect(card.locator(END_ROW), 'the keyboard on the request’s row').toBeFocused();

      await request.getByRole('button', { name: 'Allow once', exact: true }).click(); // the stub scenario delivers it
      await expect(card.locator('[data-request-card]')).toHaveCount(0);
      await card.getByRole('button', { name: 'Close session card' }).click();
      await expect(compact.getByRole('textbox', { name: 'Message' })).toBeVisible();
      await expect(compact.getByRole('button', { name: /^Waiting for you/ }), 'nothing waits: no line').toHaveCount(0);
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    });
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
  test('the divider holds a session at 320, arms past 160, disarms, floats on release; the card at the bottom right; the round trip; Close, the bar, ⌥⌘B; the panel card at the bottom right', async () => {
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
      const bar = main.getByRole('region', { name: 'Chat' }); // UX wave U10b (O-43): what Close leaves
      const openConversation = bar.getByRole('button', { name: 'Open conversation' });
      const composers = page.locator(`section[data-composer="${address}"]`);
      const left = page.locator('[data-pane="0"]');
      const right = page.locator('[data-pane="1"]');
      // the left column's width, as the main area's grid lays it out (a collapsed pane's body keeps its width, hidden)
      const leftWidth = () => area.evaluate((el) => Math.round(parseFloat(getComputedStyle(el).gridTemplateColumns.split(' ')[0]!)));
      const valueNow = async () => Number(await divider.getAttribute('aria-valuenow'));
      const corner = async (of: Locator, within: Locator) => {
        const [region, box] = [(await within.boundingBox())!, (await of.boundingBox())!];
        return { right: Math.round(region.x + region.width - (box.x + box.width)), bottom: Math.round(region.y + region.height - (box.y + box.height)) };
      };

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
        expect(await corner(card, area)).toEqual({ right: 16, bottom: 16 });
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

      await test.step('Close leaves the bar at the bottom right with no composer behind it; Open conversation reopens the card', async () => {
        await card.getByRole('button', { name: 'Close session card' }).click();
        await expect(card).toHaveCount(0);
        await expect(openConversation).toBeVisible();
        expect(await corner(bar, area)).toEqual({ right: 16, bottom: 16 });
        await expect(composers, 'the compact composer remains usable').toHaveCount(1);
        await openConversation.click();
        await expect(card).toBeVisible();
        await expect(card.getByRole('textbox', { name: 'Message' })).toBeFocused();
      });

      await test.step('⌥⌘B docks the split card first; a second press floats the panel, its card at the panel’s bottom right', async () => {
        await menu(app, 'panel.float');
        await expect(card).toHaveCount(0);
        await expect.poll(valueNow).toBe(r0);
        await expect(left.locator(`section[data-composer="${address}"]`)).toBeVisible();
        await expect.poll(() => atEnd(paneScroller), 'docked at the end').toBe(true);
        const panelCard = s.panel.getByRole('region', { name: 'Session card' });
        await expect(panelCard).toHaveCount(0);
        await openSurface(page, 'Session info'); // UX2 has no implicit empty panel to float.
        await menu(app, 'panel.float');
        await expect(panelCard).toBeVisible();
        await expect(panelCard.getByRole('textbox', { name: 'Message' })).toHaveText(`${DRAFT} and in the card`);
        expect(await corner(panelCard, s.panel)).toEqual({ right: 16, bottom: 16 });
        await menu(app, 'panel.float');
        await expect(panelCard).toHaveCount(0);
        await expect(composers).toHaveCount(1);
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

// The element's right and bottom gaps to `within`'s right and bottom edges, in px.
async function cornerIn(of: Locator, within: Locator): Promise<{ right: number; bottom: number }> {
  const [region, box] = [(await within.boundingBox())!, (await of.boundingBox())!];
  return { right: Math.round(region.x + region.width - (box.x + box.width)), bottom: Math.round(region.y + region.height - (box.y + box.height)) };
}
// The accessible name of the element right after `button`, in its row.
const nextControl = (button: Locator) => button.evaluate((el) => el.nextElementSibling?.getAttribute('aria-label') ?? null);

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

  test('the panel’s float over a side surface: the bar, Hide chat, Show chat before the float control, ⌥⌘B from hidden; while the bar shows, a request opens the card', async () => {
    await withScenario(async (maws, panel) => {
      const { page, app } = maws;
      const card = panel.getByRole('region', { name: 'Session card' });
      const bar = panel.getByRole('region', { name: 'Chat' });
      const openConversation = bar.getByRole('button', { name: 'Open conversation' });
      const showChat = panel.getByRole('button', { name: 'Show chat' });
      await (await sidebarRow(page, CHARTER)).click(); // its permission arrives at 3 s on the scenario clock
      await openSurface(page, 'Session info');
      await menu(app, 'panel.float');
      await expect(card).toBeVisible();

      await test.step('Close leaves the bar at the panel’s lower right, 484 px, the keyboard on Open conversation', async () => {
        await card.getByRole('button', { name: 'Close session card' }).click();
        await expect(bar).toBeVisible();
        await expect(openConversation).toBeFocused();
        expect(Math.round((await bar.boundingBox())!.width)).toBe(484);
        expect(await cornerIn(bar, panel)).toEqual({ right: 16, bottom: 16 });
      });

      await test.step('Hide chat: Show chat directly before the float control, which keeps its label; ⌥⌘B opens the card', async () => {
        await bar.getByRole('button', { name: 'Hide chat' }).click();
        await expect(bar).toHaveCount(0);
        await expect(showChat).toBeFocused();
        expect(await nextControl(showChat)).toBe('Open session card');
        await menu(app, 'panel.float');
        await expect(card).toBeVisible();
        await expect(card.getByRole('textbox', { name: 'Message' })).toBeFocused();
        await expect(showChat).toHaveCount(0);
      });

      await test.step('with the keyboard in the bar, a new request opens the card and its composer takes the keyboard', async () => {
        await card.getByRole('button', { name: 'Close session card' }).click();
        await bar.getByRole('textbox', { name: 'Message' }).click();
        await advanceTo(app, 3000);
        await expect(card).toBeVisible();
        await expect(card.getByRole('group', { name: 'Approval needed' })).toBeVisible();
        await expect(bar).toHaveCount(0);
      });
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    });
  });

  // M7 decision 11 (ruled 2026-11-15 as F6), on a head that holds U1b: its compact pane draws "Waiting for you N" (the word cut, N113)
  // above the composer (`SessionPane`'s compact branch) and docks nothing of a request in it, so the bar shows the line
  // on its raised surface and the box stays the box.
  test('the combined scene with U1b: a request while the chat is hidden opens nothing; Show chat carries the waiting mark and brings the bar with “Waiting for you 1”; Open conversation draws the request', async () => {
    await withScenario(async (maws, panel) => {
      const { page, app } = maws;
      const card = panel.getByRole('region', { name: 'Session card' });
      const bar = panel.getByRole('region', { name: 'Chat' });
      const showChat = panel.getByRole('button', { name: 'Show chat' });
      const waitingLine = bar.getByRole('button', { name: /^Waiting for you \d+ requests?$/ }); // the word cut (N113)
      await (await sidebarRow(page, CHARTER)).click(); // its permission arrives at 3 s on the scenario clock
      await openSurface(page, 'Session info');
      await menu(app, 'panel.float');
      await card.getByRole('button', { name: 'Close session card' }).click();
      await bar.getByRole('button', { name: 'Hide chat' }).click();
      await expect(showChat).toBeFocused();
      await expect(showChat, 'nothing waits yet').not.toHaveAttribute('aria-description', /.+/);

      await advanceTo(app, 3000);
      await expect(showChat.locator('[data-session-mark="waiting"]')).toHaveCount(1);
      await expect(showChat).toHaveAttribute('aria-description', 'Waiting for you');
      await expect(card, 'a request while hidden opens nothing').toHaveCount(0);
      await expect(bar).toHaveCount(0);
      await expect(showChat, 'a request takes no keyboard').toBeFocused();

      await showChat.click();
      await expect(bar).toBeVisible();
      await expect(waitingLine).toHaveText('Waiting for you 1');
      await expect(waitingLine).toHaveAccessibleName('Waiting for you 1 request');
      await expect(bar.locator('[data-bar-surface][data-raised]'), 'the line stands on the raised surface').toHaveCount(1);
      const [line, box] = [(await waitingLine.boundingBox())!, (await bar.locator('[data-composer-box]').boundingBox())!];
      expect(line.y + line.height, 'the line above the box').toBeLessThanOrEqual(box.y);
      await expect(bar.locator('[data-request-card]'), 'nothing of the request is drawn in the bar').toHaveCount(0);
      await expect(bar.getByRole('textbox', { name: 'Message' }), 'the keyboard in the box, as after any Show chat').toBeFocused();
      await bar.getByRole('button', { name: 'Open conversation' }).click();
      await expect(card.locator('[data-request-end]').getByRole('group', { name: 'Approval needed' }), 'the card draws the request').toBeVisible();
      await expect(bar).toHaveCount(0);
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    });
  });
});

// ---- P3-G: the panel header and the editor host contract (the P3-G execution document, M3; acceptance 9 and 10) ---------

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
      await expect(panel.summary).toBeVisible();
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
  });
});

// ---- UX wave U8b: the side column's tabs and its second group (docs/doperpowers/plans/2026-11-12-ux-wave-U8b-column-and-tabs.md,
// M2 decision 2 and M3) ---------------------------------------------------------------------------------------------------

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

// A tool chosen from the lower group's "+", by the pointer or by keys alone (the menu opened with Enter, the item reached
// with the arrow keys and chosen with Enter).
async function addBelow(page: Page, name: string, by: 'pointer' | 'keys'): Promise<void> {
  const add = sideGroup(page, 'lower').getByRole('button', { name: 'Add a tool', exact: true });
  const item = page.getByRole('menuitem', { name, exact: true });
  if (by === 'pointer') {
    await add.click();
    await item.click();
    return;
  }
  await add.focus();
  await page.keyboard.press('Enter');
  await expect(item).toBeVisible();
  // A menu opened by keys takes the keyboard to its first item once it has mounted; the walk starts only from there, since
  // a press that lands before that entry focus moves one past it and the menu does not wrap.
  const items = page.locator('[data-side-group-menu="lower"]').getByRole('menuitem');
  await expect(items.first(), 'the menu opened by keys focuses its first item').toBeFocused();
  const at = () => items.evaluateAll((nodes) => nodes.indexOf(document.activeElement as HTMLElement));
  const count = await items.count();
  for (let step = 1; step < count && !(await item.evaluate((element) => element === document.activeElement)); step += 1) {
    const from = await at();
    await page.keyboard.press('ArrowDown');
    await expect.poll(at, { message: `ArrowDown moves the keyboard on from item ${from}` }).not.toBe(from);
  }
  const holder = await page.evaluate(() => {
    const element = document.activeElement;
    if (!element) return 'nothing';
    return `${element.getAttribute('role') ?? element.tagName.toLowerCase()} "${(element.getAttribute('aria-label') ?? element.textContent ?? '').trim()}"`;
  });
  await expect(item, `${name} reached by ArrowDown; the keyboard is on ${holder}`).toBeFocused();
  await page.keyboard.press('Enter');
}

test.describe('the side column’s tabs and groups (UX wave U8b)', () => {
  test.use({ mawsEnv: HARNESS_ENV });

  // Addendum 7 of the branch review's fix wave: a frame of another origin (the Artifacts viewer's delivered page) took the
  // pointer's events from the bar as soon as a drag reached it, so the bar never moved toward it. A frame of the artifact
  // scheme fills one group's body, then the other's, and the bar is dragged into it each time.
  test('the bar between the groups drags over a frame of another origin in either group, and the release ends the drag', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    const { page } = maws;
    for (const tool of ['harness-stub', 'session-info']) await panel.call('addTool', tool);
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

  // M2, decision 2: maintaining the refs is not choosing a tab. A tab that arrives unasked joins the strip and replaces
  // nothing; a ref removed elsewhere changes nothing in view; a hidden column stays hidden. The tab added here is the
  // plugin roster's own call for a pane it adds (`panelHost.addTool(…, { activate: false })`, engine-surface/panes.ts),
  // made for a stub: this page runs no engine to push a roster.
  test('a tab added unasked, as a plugin roster adds its pane, joins the strip while Review stays in view, and a hidden column stays hidden', async ({ maws }) => {
    await withRepository(async (repo) => {
      const panel = await PanelPage.open(maws);
      const { page } = maws;
      const upper = sideGroup(page, 'upper');
      await panel.call('setSession', 'A', { directory: repo.dir }); // Review over a real repository
      await openSurface(page, 'Review');
      await expect(upper).toHaveAttribute('aria-label', 'Review');

      const quiet = await panel.call('addTool', 'harness-stub', { activate: false });
      await expect.poll(() => sideTabNames(page, 'upper'), 'it joins the strip').toEqual(['Review', 'Stub']);
      await expect(upper, 'Review stays in view').toHaveAttribute('aria-label', 'Review');
      await expect(sideTab(upper, 'Review')).toHaveAttribute('aria-selected', 'true');
      await expect(surface(page, 'review')).toBeVisible();
      await expect(page.locator('[data-region="panel"] [data-surface]'), 'one tool in view').toHaveCount(1);

      expect(await panel.call('closeTab', quiet)).toBe(true); // a ref removed by the host, not by the strip
      await expect.poll(() => sideTabNames(page, 'upper')).toEqual(['Review']);
      await expect(surface(page, 'review')).toBeVisible();

      await hideSurface(page, 'Review');
      await expect(sideColumn(page)).toHaveCount(0);
      await panel.call('addTool', 'harness-stub', { activate: false });
      expect((await panel.tabs()).map((tab) => tab.toolId)).toEqual(['review', 'harness-stub']);
      await expect(sideColumn(page), 'the hidden column stays hidden').toHaveCount(0);
      await expect(panel.summary).toBeVisible();

      await openSurface(page, 'Review');
      await expect.poll(() => sideTabNames(page, 'upper')).toEqual(['Review', 'Stub']);
      await expect(upper).toHaveAttribute('aria-label', 'Review');
      panel.expectQuietConsole();
    });
  });

  // M3: the second group, by a tab's menu only ("Move below" from the upper group, "Move above" from the lower one; a right
  // click, or Shift+F10 and the keys), the bar between the groups (its keys and a drag, each group kept to 120 px at least:
  // panel/group-split.ts), the lower group's "+" opening below, and the lower group closing with its last tab.
  test('Move below and Move above from a tab’s menu by pointer and by keys, the bar within its floors, the lower group’s “+” opening below, and its last tab closing', async ({ maws }) => {
    const panel = await PanelPage.open(maws);
    const { page } = maws;
    const upper = sideGroup(page, 'upper');
    const lower = sideGroup(page, 'lower');
    const inView = () => page.locator('[data-region="panel"] [data-surface]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
    for (const tool of ['harness-stub', 'session-info', 'harness-single']) await panel.call('addTool', tool);

    await test.step('three tabs, one in view: nothing is placed under another', async () => {
      await expect.poll(() => sideTabNames(page, 'upper')).toEqual(['Stub', 'Session info', 'Single']);
      expect(await inView()).toEqual(['Single']);
      await expect(lower).toHaveCount(0);
    });

    await test.step('Move below by the pointer: the tab in view stays above, the moved tab is in view below', async () => {
      await moveSideTab(page, 'Session info', 'below');
      await expect(lower).toHaveAttribute('aria-label', 'Session info');
      await expect(upper).toHaveAttribute('aria-label', 'Single');
      await expect.poll(() => sideTabNames(page, 'upper')).toEqual(['Stub', 'Single']);
      expect(await sideTabNames(page, 'lower')).toEqual(['Session info']);
      expect(await inView()).toEqual(['Single', 'Session info']);
      await expect(lower.getByRole('button', { name: 'Hide side column', exact: true }), 'the region’s controls stay on the first strip').toHaveCount(0);
    });

    await test.step('Move above by keys: the lower group’s only tab comes into view above, and one group is left', async () => {
      await moveSideTabByKeys(page, 'Session info', 'above');
      await expect(lower).toHaveCount(0);
      await expect(upper).toHaveAttribute('aria-label', 'Session info');
      await expect.poll(() => sideTabNames(page, 'upper')).toEqual(['Stub', 'Session info', 'Single']);
    });

    await test.step('Move below by keys', async () => {
      await moveSideTabByKeys(page, 'Stub', 'below');
      await expect(lower).toHaveAttribute('aria-label', 'Stub');
      await expect(upper).toHaveAttribute('aria-label', 'Session info');
      await expect.poll(() => sideTabNames(page, 'upper')).toEqual(['Session info', 'Single']);
      expect(await sideTabNames(page, 'lower')).toEqual(['Stub']);
    });

    await test.step('the bar shares the height by keys and by a drag, neither group under 120 px', async () => {
      const bar = sideColumn(page).getByRole('separator', { name: 'Resize groups', exact: true });
      await expect(bar).toHaveAttribute('aria-orientation', 'horizontal');
      const height = async (group: Locator) => Math.round((await group.boundingBox())!.height);
      const share = async () => (await panel.layout<{ lower: Record<string, { share: number }> }>('panelTools.groups'))?.lower[await addressed(page, 'A')]?.share ?? null;
      await expect.poll(share, 'an even split at first').toBe(0.5);
      const start = await height(lower);
      await bar.focus();
      await page.keyboard.press('ArrowUp'); // the bar up a step: the lower group grows by 8 px
      await expect.poll(() => height(lower)).toBe(start + 8);
      await page.keyboard.press('Shift+ArrowDown'); // down a big step: 32 px
      await expect.poll(() => height(lower)).toBe(start + 8 - 32);
      await page.keyboard.press('End'); // the lower group as tall as it may be
      await expect.poll(() => height(upper), 'the upper group keeps its floor').toBeGreaterThanOrEqual(120);
      const tallest = await height(lower);
      await page.keyboard.press('ArrowUp');
      await expect.poll(() => height(lower), 'and goes no further').toBe(tallest);
      await page.keyboard.press('Home'); // as short as it may be
      await expect.poll(() => height(lower), 'the lower group keeps its floor').toBeGreaterThanOrEqual(120);
      const shortest = await height(lower);
      expect(shortest).toBeLessThan(tallest);

      // A drag past either end stops at the same bounds.
      const bottom = await page.evaluate(() => window.innerHeight - 1);
      const dragTo = async (y: number) => {
        const box = (await bar.boundingBox())!;
        const x = box.x + box.width / 2;
        await page.mouse.move(x, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(x, y, { steps: 8 });
        await page.mouse.up();
      };
      await dragTo(1);
      await expect.poll(() => height(lower), 'dragged to the window’s top').toBe(tallest);
      expect(await height(upper)).toBeGreaterThanOrEqual(120);
      await dragTo(bottom);
      await expect.poll(() => height(lower), 'dragged to the window’s bottom').toBe(shortest);
      const stored = await share();
      expect(stored, 'the stored share').not.toBeNull();
      expect(stored!).toBeGreaterThanOrEqual(0.2);
      expect(stored!).toBeLessThanOrEqual(0.8);
    });

    await test.step('the lower group’s “+” opens below, by the pointer and by keys alone', async () => {
      await addBelow(page, 'Agents', 'pointer');
      await expect(lower).toHaveAttribute('aria-label', 'Agents');
      await expect(upper, 'the upper group’s tab in view is left alone').toHaveAttribute('aria-label', 'Session info');
      await expect.poll(() => sideTabNames(page, 'lower')).toEqual(['Stub', 'Agents']);
      await addBelow(page, 'Background', 'keys');
      await expect(lower).toHaveAttribute('aria-label', 'Background');
      await expect(upper).toHaveAttribute('aria-label', 'Session info');
      await expect.poll(() => sideTabNames(page, 'lower')).toEqual(['Stub', 'Agents', 'Background']);
      expect(await sideTabNames(page, 'upper')).toEqual(['Session info', 'Single']);
    });

    await test.step('closing the lower group’s last tab leaves one group', async () => {
      await closeSideTab(page, 'Background');
      await expect(lower, 'its neighbour comes into view').toHaveAttribute('aria-label', 'Agents');
      await closeSideTab(page, 'Agents');
      await expect(lower).toHaveAttribute('aria-label', 'Stub');
      await closeSideTab(page, 'Stub');
      await expect(lower).toHaveCount(0);
      await expect(sideColumn(page).getByRole('separator', { name: 'Resize groups', exact: true })).toHaveCount(0);
      await expect(upper).toHaveAttribute('aria-label', 'Session info');
      await expect.poll(() => sideTabNames(page, 'upper')).toEqual(['Session info', 'Single']);
      await expect.poll(async () => (await panel.layout<{ lower: Record<string, unknown> }>('panelTools.groups'))?.lower[await addressed(page, 'A')] ?? null, 'no lower group stored').toBeNull();
    });
    panel.expectQuietConsole();
  });
});

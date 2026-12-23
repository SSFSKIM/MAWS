// C9's end-to-end (acceptance items 2 to 8, 10's link and theme halves, 11's simulated loss and 12): the built app
// under MAWS_HARNESS=1 on the `#panel` harness page, with the real renderer, the real PTY host and real login shells.
// Commands are typed into a terminal through `pty.write` (the harness's `terminals.type`), exactly the bytes a
// keystroke would send; Playwright's keyboard is used only where the key path itself is under test. While a test
// neither types nor scrolls through Playwright, the page's input guard cancels and counts physical wheel and key events
// (the owner's trackpad reaches Playwright's window on this Mac), and the count is reported as an annotation. The copy
// case's clipboard steps drive the Mac's one pasteboard, so a run needs it to itself while they run (they take it
// through `withNativeClipboard`, which serializes MAWS runs and writes back what it held unless something else has
// copied since; support/clipboard.ts). The shells start over the launch's scratch shell home (support/launch.ts), so
// none writes the owner's history.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { logicalLines } from '../test/support/terminal-lines'; // UX wave U8b, Addendum 5
import { PROFILE_VARIABLE } from '../test/support/shell-home';
import { withNativeClipboard } from './support/clipboard';
import { REPO_ROOT, test } from './support/launch';
import { latencyBudgets, MEASURED_WAIT_MS } from './support/latency';
import { openSurface, pinSurfaceForSessions, showSessionCards, sideColumn, sideGroup, surface } from './support/shell';
import { addressed } from './support/address'; // UX wave U6b-5a
import { launchReady, turnsJournal } from './support/c7-replay'; // UX wave U6b-5a
import { menu } from './support/menu'; // UX wave U6b-5a
import { zoomTo } from './support/zoom'; // UX wave U6b-5b
import { ofKind, scene, show, type Scene } from './support/maws-tools'; // UX wave U6b-5a
import { bareOf } from '../src/shared/machine/address'; // P5 O6 M2: the page's pty ids are addresses; the raw bridge's are bare

// The parent-session variables a terminal must never inherit (§4.1), two engine-launch ones (D-19) and an Electron
// switch a launcher sets (`ELECTRON_RENDERER_URL` itself would make the built app a dev-server client), set to fake
// values in the app's own environment so the exclusion is proven wherever the suite runs; with the app's own
// `MAWS_HARNESS` and `MAWS_E2E`, which a terminal must not pass on either. The launcher's `NODE_OPTIONS` is pinned in
// `src/pty-host/env.test.ts` only: Playwright's Electron launcher deletes `NODE_OPTIONS` from the environment it is given,
// so no launch here can carry one.
const INHERITED = {
  CLAUDE_CODE_SESSION_ID: 'e2e-parent-session',
  CLAUDE_PID: '424242',
  CLAUDECODE: '1',
  ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/e2e',
  ANTHROPIC_AUTH_TOKEN: 'e2e-token',
  ELECTRON_MAWS_E2E_LAUNCHER: '1',
};
// C8a (the stand-in fold): the #panel page is C8a's product host over the harness scenario (ruling O1), so main knows its
// sessions A and B and accepts their panel keys.
test.use({ mawsEnv: { MAWS_HARNESS: '1', MAWS_SESSION_SOURCE: 'stub:test/fixtures/panel/harness-sessions.json', ...INHERITED } });

const DIR_A = '/tmp/maws-harness/a';
const DIR_B = '/tmp/maws-harness/b';
const FOX = "yes 'the quick brown fox jumps over the lazy dog 0123456789' | head -c 50000000";
const W3 = "seq -f '%.0f' 1 20000000";
const W3_OUTPUT_BYTES = 168_888_897;
const W3_LINE_FEEDS = 20_000_000;
const SCROLLBACK = 10_000;

type TerminalId = string;
interface Info {
  id: TerminalId;
  appSessionId: string;
  label: string;
  cwd: string;
  ptyId: string | null;
  pid: number | null;
  status: 'starting' | 'running' | 'exited' | 'lost';
  title: string | null;
  acceleration: 'webgl' | 'dom';
  visible: boolean;
  reconnect: 'exact' | 'lossy' | null;
  error: string | null;
}
interface Modes {
  alternateScreen: boolean;
  bracketedPaste: boolean;
  applicationCursorKeys: boolean;
  mouseTracking: string;
}
interface Snap {
  count: number;
  rows: number;
  cols: number;
  first: string;
  screen: string[];
  wrapped: boolean[]; // per screen row: it continues the row above it (the buffer's soft wrap)
  modes: Modes;
}
interface Counters {
  bytes: number;
  lineFeeds: number;
  carriageReturns: number;
}
interface Tab {
  id: string;
  toolId: string;
  title: string;
  pinned: boolean;
  home: string;
  selected: boolean;
  terminalId: TerminalId | null;
}
type Api = Record<string, Record<string, (...args: unknown[]) => unknown>>;
type HarnessWindow = { __maws_harness?: Api & { page: string } };

// The `#panel` page driven through `window.__maws_harness`.
class Harness {
  constructor(
    readonly page: Page,
    readonly app: ElectronApplication,
  ) {}

  call<T>(namespace: 'panel' | 'terminals' | 'keys', method: string, ...args: unknown[]): Promise<T> {
    return this.page.evaluate(
      ([namespace, method, args]) => (window as unknown as HarnessWindow).__maws_harness![namespace]![method]!(...args),
      [namespace, method, args] as const,
    ) as Promise<T>;
  }

  // The window opens on the harness entry, C6's hash router, on its default page; `#panel` is a hash route. A mounted
  // page has assigned `window.__maws_harness`, which also means the router listens for `hashchange` (its effect runs
  // in the same commit). After a reload the page comes back on `#panel`.
  async load(): Promise<TerminalId[]> {
    await this.page.waitForFunction(() => (window as unknown as HarnessWindow).__maws_harness !== undefined, null, { timeout: 15_000 });
    await this.page.evaluate(() => (location.hash = '#panel'));
    await this.page.waitForFunction(() => (window as unknown as HarnessWindow).__maws_harness?.page === 'panel', null, { timeout: 15_000 });
    const adopted = await this.call<TerminalId[]>('panel', 'ready');
    // C8a (the stand-in fold): the product panel is a side column; maximized, it gives the terminal the window's width
    // that C9's stand-in page did, which these cases' line and wrap assertions are calibrated for.
    await this.call('panel', 'maximize', true);
    return adopted;
  }

  sessions = () => this.page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness!.panel!.sessions as unknown as { A: string; B: string });
  tabs = () => this.call<Tab[]>('panel', 'tabs');
  list = () => this.call<Info[]>('terminals', 'list');
  info = async (id: TerminalId) => (await this.list()).find((info) => info.id === id);
  type = (id: TerminalId, data: string) => this.call<void>('terminals', 'type', id, data);
  run = (id: TerminalId, command: string) => this.type(id, `${command}\r`);
  counters = (id: TerminalId) => this.call<Counters>('terminals', 'counters', id);

  async addTerminal(): Promise<{ tabId: string; id: TerminalId }> {
    const tabs = await this.tabs();
    const before = new Set(tabs.map((tab) => tab.id));
    await openSurface(this.page, 'Terminal');
    if (tabs.some((tab) => tab.toolId === 'terminal')) await addTerminalFromStrip(this.page);
    const tab = (await this.tabs()).find((tab) => !before.has(tab.id))!;
    return { tabId: tab.id, id: tab.terminalId! };
  }

  snap(id: TerminalId): Promise<Snap> {
    return this.page.evaluate((id) => {
      const probe = (window as unknown as HarnessWindow).__maws_harness!.terminals!.probe!(id) as {
        rows: number;
        cols: number;
        line(row: number): string;
        wrapped(row: number): boolean;
        lineCount(): number;
        modes(): Modes;
      };
      const count = probe.lineCount();
      const base = Math.max(0, count - probe.rows);
      return {
        count,
        rows: probe.rows,
        cols: probe.cols,
        first: probe.line(0),
        screen: Array.from({ length: probe.rows }, (_, i) => probe.line(base + i)),
        wrapped: Array.from({ length: probe.rows }, (_, i) => probe.wrapped(base + i)),
        modes: probe.modes(),
      };
    }, id);
  }

  // Every buffer line (scrollback first), right-trimmed.
  lines(id: TerminalId): Promise<string[]> {
    return this.page.evaluate((id) => {
      const probe = (window as unknown as HarnessWindow).__maws_harness!.terminals!.probe!(id) as { line(row: number): string; lineCount(): number } | null;
      return probe ? Array.from({ length: probe.lineCount() }, (_, i) => probe.line(i)) : []; // null until the renderer exists
    }, id);
  }

  async hasLine(id: TerminalId, text: string): Promise<boolean> {
    return (await this.lines(id)).some((line) => line.trim() === text);
  }

  // The screen has not changed for `quiet` ms.
  async idle(id: TerminalId, quiet = 600): Promise<void> {
    let last = JSON.stringify((await this.snap(id)).screen);
    let since = Date.now();
    for (;;) {
      await sleep(150);
      const now = JSON.stringify((await this.snap(id)).screen);
      if (now !== last) [last, since] = [now, Date.now()];
      else if (Date.now() - since >= quiet) return;
    }
  }

  async prompt(id: TerminalId, timeout = 15_000): Promise<void> {
    await expect
      .poll(async () => (await this.info(id))?.status === 'running' && (await this.snap(id)).screen.some((line) => line.trim() !== ''), { timeout, message: 'a prompt' })
      .toBe(true);
    await this.idle(id);
  }

  // Runs a command and waits until a line equal to `text` is in the buffer.
  async expectLine(id: TerminalId, text: string, timeout = 5_000): Promise<void> {
    await expect.poll(() => this.hasLine(id, text), { timeout, message: `a line reading ${text}` }).toBe(true);
  }

  // The centre of a cell of the visible screen, in page coordinates.
  cellPoint(id: TerminalId, col: number, row: number): Promise<{ x: number; y: number }> {
    return this.page.evaluate(
      ([id, col, row]) => {
        const screen = document.querySelector(`[data-terminal-id="${id}"] .xterm-screen`)!.getBoundingClientRect();
        const probe = (window as unknown as HarnessWindow).__maws_harness!.terminals!.probe!(id) as { cols: number; rows: number };
        return { x: screen.left + ((col + 0.5) * screen.width) / probe.cols, y: screen.top + ((row + 0.5) * screen.height) / probe.rows };
      },
      [id, col, row] as const,
    );
  }

  // Instance tabs are tabs of the side column's strip (UX wave U8b), never the shell's main tab row.
  tab = (tabId: string) => sideColumn(this.page).locator(`[data-side-strip] [data-tab-id="${tabId}"]`);
  async selectTerminalTab(tabId: string): Promise<void> {
    await openSurface(this.page, 'Terminal');
    await this.tab(tabId).getByRole('tab').click();
  }
  bar = (name: string) => surface(this.page, 'terminal').getByRole('status', { name });
}

// Another terminal, from the "+" (`Add a tool`) of the strip of the group it is in view in; answers when the menu's
// Terminal was chosen, the moment the opening is measured from.
async function addTerminalFromStrip(page: Page): Promise<number> {
  await sideGroup(page, 'upper').locator('[data-side-strip]').getByRole('button', { name: 'Add a tool', exact: true }).click();
  const item = page.getByRole('menuitem', { name: 'Terminal', exact: true });
  await expect(item).toBeVisible();
  const chosen = Date.now();
  await item.click();
  return chosen;
}

const harnessOf = async (maws: { page: Page; app: ElectronApplication }) => {
  const harness = new Harness(maws.page, maws.app);
  await harness.load();
  return harness;
};

// The input guard around a stretch of the test that sends no Playwright keys or wheel; the count is reported.
async function guarded<T>(harness: Harness, body: () => Promise<T>): Promise<T> {
  await harness.page.evaluate(() => ((window as unknown as HarnessWindow).__maws_harness!.panel!.inputGuard as unknown as { arm(): void }).arm());
  try {
    return await body();
  } finally {
    const blocked = await harness.page
      .evaluate(() => ((window as unknown as HarnessWindow).__maws_harness?.panel?.inputGuard as unknown as { disarm(): number } | undefined)?.disarm() ?? 0)
      .catch(() => -1);
    test.info().annotations.push({ type: 'blockedInputEvents', description: String(blocked) });
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Waits, frame by frame, until a buffer line reads `text` (trimmed), or with `null` until any line is non-empty (the
// terminal may have no renderer yet). The page's CSP allows no eval, so the matcher travels as data.
async function untilLine(h: Harness, id: TerminalId, text: string | null, timeout = MEASURED_WAIT_MS): Promise<void> {
  await h.page.waitForFunction(
    ([id, text]) => {
      const probe = (window as unknown as HarnessWindow).__maws_harness!.terminals!.probe!(id) as { line(row: number): string; lineCount(): number } | null;
      if (!probe) return false;
      return Array.from({ length: probe.lineCount() }, (_, i) => probe.line(i).trim()).some((line) => (text === null ? line !== '' : line === text));
    },
    [id, text] as const,
    { polling: 'raf', timeout },
  );
}

// The debug strip's PTY host state reads `ready`.
async function hostReady(h: Harness): Promise<void> {
  await expect(h.page.getByLabel('pty host state')).toHaveText(/^host ready pid \d+/, { timeout: 15_000 });
}

// `kill(pid, 0)` sends nothing; it throws ESRCH once the process is gone.
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
}

test('opens a login shell in the session directory with the terminal environment', async ({ maws }) => {
  const within = latencyBudgets();
  const h = await harnessOf(maws);
  const { page } = maws;
  const A = (await h.sessions()).A;
  // The first shell opens from the surface row; another from the side column's "+" (UX wave U8b: a terminal is a tab of
  // the strip). Both measure from the opening action to the first visible line, under the same cold and warm prompt
  // bounds.
  const openFromChrome = async (): Promise<{ id: TerminalId; ms: number }> => {
    const before = new Set((await h.tabs()).map((t) => t.id));
    const terminal = surface(page, 'terminal');
    const shown = await terminal.isVisible();
    let clicked = Date.now();
    if (shown) clicked = await addTerminalFromStrip(page);
    else await openSurface(page, 'Terminal');
    const tab = (await h.tabs()).find((t) => !before.has(t.id))!;
    expect(tab).toMatchObject({ toolId: 'terminal', selected: true, home: A });
    await expect(h.tab(tab.id).getByRole('tab')).toHaveAttribute('aria-selected', 'true');
    await untilLine(h, tab.terminalId!, null);
    return { id: tab.terminalId!, ms: Date.now() - clicked };
  };

  // Acceptance item 2: the first terminal after launch, opened as soon as the host reads ready, also waits for what is
  // left of the host's one-time login-shell environment capture; it is held to three seconds and its number logged.
  await hostReady(h);
  const cold = await openFromChrome();
  within('coldPromptMs', cold.ms, 3_000, 'the first terminal after launch shows a prompt within three seconds');
  await h.prompt(cold.id);
  // A terminal opened in the running app: two seconds from the click.
  const warm = await openFromChrome();
  within('promptMs', warm.ms, 2_000, 'a prompt appears within two seconds');
  const id = warm.id;
  await h.prompt(id);

  await guarded(h, async () => {
    await h.run(id, 'pwd');
    await h.expectLine(id, DIR_A);
    await h.run(id, `printf '%s\\n' "T:$TERM" "P:$TERM_PROGRAM" "S:$CLAUDE_CODE_FORCE_SYNC_OUTPUT" "L:$LANG$LC_ALL$LC_CTYPE"`);
    await h.expectLine(id, 'T:xterm-256color');
    await h.expectLine(id, 'P:MAWS');
    await h.expectLine(id, 'S:1');
    expect((await h.lines(id)).some((line) => /^L:.+/.test(line.trim())), 'a non-empty locale').toBe(true);
    await h.run(id, `echo "N:$(env | grep -c -E '^(CLAUDE_CODE_SESSION_ID|CLAUDE_PID|CLAUDECODE|ANTHROPIC_BASE_URL|ANTHROPIC_AUTH_TOKEN|MAWS_[A-Z_]*|ELECTRON_MAWS_E2E_LAUNCHER)=')"`);
    await h.expectLine(id, 'N:0');
    const shell = process.env.SHELL ?? '/bin/zsh';
    await h.run(id, 'echo "0:$0"');
    await h.expectLine(id, `0:${shell}`);
    if (shell.endsWith('zsh')) {
      await h.run(id, `[[ -o login ]] && echo "LOGIN:yes"`);
      await h.expectLine(id, 'LOGIN:yes');
      // the login profile it read and the history it keeps are the launch's scratch shell home's
      await h.run(id, `echo "PROFILE:$${PROFILE_VARIABLE}"; [[ $HISTFILE == '${maws.shellHome.replace(/'/g, "'\\''")}'/* ]] && echo "HISTORY:scratch"`);
      await h.expectLine(id, 'PROFILE:.zprofile');
      await h.expectLine(id, 'HISTORY:scratch');
    }
  });
  expect(maws.consoleErrors()).toEqual([]);
});

test('keeps its buffer and process while the Terminal surface is hidden', async ({ maws }) => {
  const h = await harnessOf(maws);
  const { tabId, id } = await h.addTerminal();
  await h.prompt(id);
  const pid = (await h.info(id))!.pid!;
  const lastNumber = async () => Math.max(0, ...(await h.lines(id)).map((line) => Number(/^line (\d+)$/.exec(line.trim())?.[1] ?? 0)));

  await guarded(h, async () => {
    await h.run(id, 'for i in $(seq 1 100000); do echo line $i; sleep 0.001; done');
    await expect.poll(lastNumber, { timeout: 5_000 }).toBeGreaterThan(50);
    const before = await lastNumber();

    await showSessionCards(h.page); // showing the floating cards hides every tool surface
    await expect(h.page.locator(`[data-terminal-id="${id}"]`), 'the hidden surface is unmounted').toHaveCount(0);
    expect(await h.info(id)).toMatchObject({ visible: false, status: 'running' });
    await sleep(5_000);

    await h.selectTerminalTab(tabId);
    await expect(h.page.locator(`[data-terminal-id="${id}"]`)).toHaveCount(1);
    const lines = await h.lines(id);
    expect(lines.some((line) => line.trim() === 'line 1') || lines.length >= SCROLLBACK, 'the buffer was not restarted').toBe(true);
    expect(lines.some((line) => line.trim() === `line ${before}`), 'the lines printed before the switch are still there').toBe(true);
    const shown = await lastNumber();
    expect(shown, 'the loop kept printing while hidden').toBeGreaterThan(before);
    await expect.poll(lastNumber, { timeout: 3_000, message: 'still printing' }).toBeGreaterThan(shown);
    expect(await h.info(id)).toMatchObject({ visible: true, status: 'running', pid });
    const ptys = await h.call<{ pid: number; label: string }[]>('terminals', 'ptys');
    expect(ptys.find((pty) => pty.label === tabId)?.pid, 'pty.list shows the same pid').toBe(pid);
  });
  await h.type(id, '\x03');
});

test('pinned tab keeps its shell across sessions and warns about the worktree', async ({ maws }) => {
  const h = await harnessOf(maws);
  const { page } = maws;
  const { tabId, id } = await h.addTerminal();
  await h.prompt(id);
  const pid = (await h.info(id))!.pid!;

  await pinSurfaceForSessions(page, 'Terminal');
  await page.getByRole('group', { name: 'session' }).getByRole('button', { name: 'Session B' }).click();
  // Each session keeps its own tab in view: show the pinned terminal in B before checking its worktree warning.
  await h.selectTerminalTab(tabId);
  await expect(h.tab(tabId).getByRole('tab')).toHaveAttribute('aria-selected', 'true');
  expect(await h.info(id)).toMatchObject({ pid, status: 'running', visible: true });
  const warning = h.bar('worktree warning');
  await expect(warning).toContainText(`This terminal is in ${DIR_A}; the session now runs in ${DIR_B}.`);

  await warning.getByRole('button', { name: 'New terminal here' }).click();
  const second = (await h.tabs()).find((tab) => tab.id !== tabId)!;
  expect(second).toMatchObject({ selected: true, pinned: false, title: expect.stringMatching(/^Terminal/) });
  await h.prompt(second.terminalId!);
  await guarded(h, async () => {
    await h.run(second.terminalId!, 'pwd');
    await h.expectLine(second.terminalId!, DIR_B);
  });
  await expect(h.bar('worktree warning')).toHaveCount(0);

  await page.getByRole('group', { name: 'session' }).getByRole('button', { name: 'Session A' }).click();
  await expect(h.tab(tabId).getByRole('tab')).toHaveAttribute('aria-selected', 'true');
  await expect(h.tab(second.id), 'the unpinned tab belongs to session B').toHaveCount(0);
  await expect(h.bar('worktree warning')).toHaveCount(0);
  expect(await h.info(id)).toMatchObject({ pid, status: 'running' });
});

test('asks before closing a busy terminal', async ({ maws }) => {
  const h = await harnessOf(maws);
  const { tabId, id } = await h.addTerminal();
  await h.prompt(id);
  const pid = (await h.info(id))!.pid!;

  await h.run(id, 'sleep 1000');
  await expect.poll(async () => (await h.page.evaluate(async (ptyId) => window.maws.invoke('pty.foreground', { ptyId: ptyId as never }), bareOf((await h.info(id))!.ptyId!)))).toMatchObject({ ok: true, value: { busy: true } });
  await h.tab(tabId).getByRole('button', { name: 'Close Terminal' }).click();
  const confirm = h.page.getByRole('alert', { name: 'close confirmation' });
  await expect(confirm).toHaveText(/^A command is running: sleep\. Close anyway\?/);

  await confirm.getByRole('button', { name: 'Keep' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(h.tab(tabId)).toHaveCount(1);
  expect(isAlive(pid), 'Keep leaves the shell running').toBe(true);
  expect(await h.info(id)).toMatchObject({ status: 'running' });

  await h.tab(tabId).getByRole('button', { name: 'Close Terminal' }).click();
  await confirm.getByRole('button', { name: 'Close' }).click();
  await expect(h.tab(tabId)).toHaveCount(0);
  await expect.poll(() => isAlive(pid), { timeout: 5_000, message: 'the shell ends' }).toBe(false);

  const idle = await h.addTerminal();
  await h.prompt(idle.id);
  await h.tab(idle.tabId).getByRole('button', { name: 'Close Terminal' }).click();
  await expect(h.tab(idle.tabId), 'an idle terminal closes without a question').toHaveCount(0);
  await expect(confirm).toHaveCount(0);
});

test('shows terminal lost on host crash and respawns after restart', async ({ maws }) => {
  const within = latencyBudgets();
  const h = await harnessOf(maws);
  const { app, page } = maws;
  const { id } = await h.addTerminal();
  await h.prompt(id);
  const oldPid = (await h.info(id))!.pid!;
  const host = await page.evaluate(() => window.maws.invoke('pty.hostState', undefined));
  if (!host.ok || host.value.pid === null) throw new Error(`pty.hostState: ${JSON.stringify(host)}`);

  // Watch every frame for the lost bar with "New terminal" disabled: the host is back within about a second.
  const sawDisabled = page.waitForFunction(
    () => {
      const bar = document.querySelector('[role="status"][aria-label="terminal status"]');
      const button = Array.from(bar?.querySelectorAll('button') ?? []).find((b) => b.textContent === 'New terminal');
      return !!bar?.textContent?.includes('Terminal lost, the terminal service restarted') && !!button?.disabled;
    },
    null,
    { polling: 'raf', timeout: 5_000 },
  );
  const killedAt = Date.now();
  await app.evaluate((_electron, pid) => process.kill(pid, 'SIGKILL'), host.value.pid);
  await sawDisabled;
  const lostMs = Date.now() - killedAt;
  within('lostMs', lostMs, 2_000, 'the tab shows the lost bar within two seconds');
  expect((await h.info(id))!.status).toBe('lost');

  const status = h.bar('terminal status');
  const again = status.getByRole('button', { name: 'New terminal' });
  await expect(again, 'enabled once the host is ready').toBeEnabled({ timeout: 10_000 });
  await again.click();
  await expect(status).toHaveCount(0);
  await h.prompt(id);
  const info = (await h.info(id))!;
  expect(info.status).toBe('running');
  expect(info.pid).not.toBe(oldPid);
  await guarded(h, async () => {
    await h.run(id, 'pwd');
    await h.expectLine(id, DIR_A);
  });
});

// Terminal 1 at a zsh prompt after `seq 1 20000`; Terminal 2 running `top` after a marker line. The panel is maximized
// once Terminal exists, as the reload's `load()` leaves it: load's own maximize before the reload finds an empty surface
// stack, which UX2 docks, and a maximized panel on this page sits below the toolbar, three rows shorter, so a terminal
// sized before it would lose the oldest lines of a full scrollback when the reload's maximize shrinks it.
async function reloadScene(h: Harness) {
  const t1 = await h.addTerminal();
  await h.call('panel', 'maximize', true);
  await h.prompt(t1.id);
  await h.run(t1.id, 'seq 1 20000');
  await h.expectLine(t1.id, '20000');
  await h.idle(t1.id, 1_000);
  const t2 = await h.addTerminal();
  await h.prompt(t2.id);
  await h.run(t2.id, 'echo BEFORE-TOP-$((6*7))');
  await h.expectLine(t2.id, 'BEFORE-TOP-42');
  await h.run(t2.id, 'top -s 1');
  await expect.poll(async () => (await h.snap(t2.id)).modes.alternateScreen, { timeout: 10_000 }).toBe(true);
  await sleep(1_500);
  return { t1, t2 };
}

async function reloadAndFind(h: Harness, pids: number[]): Promise<Info[]> {
  await h.page.reload();
  await h.load();
  const infos = await h.list();
  return pids.map((pid) => {
    const info = infos.find((i) => i.pid === pid);
    if (!info) throw new Error(`no terminal with pid ${pid} after the reload: ${JSON.stringify(infos)}`);
    return info;
  });
}

test('re-adopts a live pty after reload exactly', async ({ maws }) => {
  test.setTimeout(120_000);
  const h = await harnessOf(maws);
  await guarded(h, async () => {
    const { t1, t2 } = await reloadScene(h);
    await h.selectTerminalTab(t1.tabId);
    await h.idle(t1.id);
    const before1 = await h.snap(t1.id);
    const before2 = await h.snap(t2.id);
    const pids = [(await h.info(t1.id))!.pid!, (await h.info(t2.id))!.pid!];

    const [a1, a2] = await reloadAndFind(h, pids);
    expect(a1).toMatchObject({ reconnect: 'exact', status: 'running', label: t1.tabId });
    expect(a2).toMatchObject({ reconnect: 'exact', status: 'running', label: t2.tabId });
    expect((await h.tabs()).map((tab) => tab.id).sort(), 'one tab per re-adopted shell, under its label').toEqual([t1.tabId, t2.tabId].sort());

    await h.selectTerminalTab(t1.tabId);
    await h.idle(a1!.id); // a resize or a new prompt would land meanwhile
    const after1 = await h.snap(a1!.id);
    expect([after1.cols, after1.rows], 'the size it had before the reload').toEqual([before1.cols, before1.rows]);
    expect(after1.count, 'the same lines, and no new prompt drawn').toBe(before1.count);
    expect(after1.first).toBe(before1.first);
    expect(after1.modes).toEqual(before1.modes);
    expect(after1.modes.bracketedPaste).toBe(true);

    await h.selectTerminalTab(t2.tabId);
    const frame = await h.snap(a2!.id);
    expect(frame.modes).toEqual(before2.modes);
    expect(frame.modes.alternateScreen).toBe(true);
    await expect.poll(async () => JSON.stringify((await h.snap(a2!.id)).screen), { timeout: 3_000, message: 'top keeps updating' }).not.toBe(JSON.stringify(frame.screen));

    await h.type(a2!.id, 'q');
    await expect.poll(async () => (await h.snap(a2!.id)).modes.alternateScreen).toBe(false);
    await h.idle(a2!.id);
    expect((await h.snap(a2!.id)).screen.some((line) => line.trim() === 'BEFORE-TOP-42'), 'the pre-top screen is back').toBe(true);
  });
});

// Ticket 1049: a checkpoint is not taken again for every quiet gap, so a reload replays what came after the last one. The
// program here asks what a terminal answers by typing (device attributes, the cursor's place, a colour) and keeps every
// byte typed to it, so an answer given again by the reloaded page would show.
test('replays the output since an older checkpoint exactly after a reload, and answers none of its queries again', async ({ maws }) => {
  test.setTimeout(120_000);
  const h = await harnessOf(maws);
  const typedTo = join(mkdtempSync(join(tmpdir(), 'maws-terminal-')), 'typed');
  const typed = () => readFileSync(typedTo, 'latin1');
  await guarded(h, async () => {
    const { tabId, id } = await h.addTerminal();
    await h.call('panel', 'maximize', true); // as reloadScene, for the size after the reload
    await h.prompt(id);
    await h.run(id, 'seq 1 30000'); // past what a checkpoint may lag, so one is taken after it
    await h.expectLine(id, '30000');
    await h.idle(id, 1_500);
    await h.run(id, `'${process.execPath}' '${join(REPO_ROOT, 'test/support/terminal-asker.mjs')}' '${typedTo}'`);
    await h.expectLine(id, 'asked everything');
    await h.idle(id, 1_500); // a quiet gap, which used to cost a checkpoint

    const host = await h.page.evaluate(async (ptyId) => {
      const answer = await window.maws.invoke('pty.attach', { ptyId: ptyId as never, credit: false });
      return answer.ok ? { checkpoint: answer.value.checkpoint?.offset ?? null, end: answer.value.nextOffset } : null;
    }, bareOf((await h.info(id))!.ptyId!));
    expect(host!.checkpoint, 'the host holds a checkpoint').not.toBeNull();
    expect(host!.end - host!.checkpoint!, 'older than what the terminal shows').toBeGreaterThan(1_000);
    const answers = typed();
    expect(answers.replaceAll('\x1b', 'ESC'), 'each query was answered once').toMatch(/^ESC\[\?1;2cESC\[\d+;\d+RESC\]11;rgb:[0-9a-f/]+ESC\\$/);
    const before = { ...(await h.snap(id)), lines: (await h.lines(id)).join('\n') };

    const [again] = await reloadAndFind(h, [(await h.info(id))!.pid!]);
    expect(again).toMatchObject({ reconnect: 'exact', status: 'running' });
    await h.selectTerminalTab(tabId);
    await h.idle(again!.id);
    expect({ ...(await h.snap(again!.id)), lines: (await h.lines(again!.id)).join('\n') }).toEqual(before);
    expect(typed(), 'and none again after the reload').toBe(answers);
    await h.type(again!.id, 'x');
    await expect.poll(typed, { message: 'the program still reads what is typed' }).toBe(`${answers}x`);
    await h.type(again!.id, '\x03');
  });
});

test('reconnects lossily with a notice when no checkpoint reaches the ring', async ({ maws }) => {
  test.setTimeout(120_000);
  const h = await harnessOf(maws);
  await guarded(h, async () => {
    const { t1, t2 } = await reloadScene(h);
    const pids = [(await h.info(t1.id))!.pid!, (await h.info(t2.id))!.pid!];
    await h.call('terminals', 'setCheckpoints', false);
    await h.selectTerminalTab(t1.tabId);
    await h.run(t1.id, 'yes | head -c 5000000');
    await h.idle(t1.id, 1_000);

    const [l1, l2] = await reloadAndFind(h, pids);
    expect(l1!.reconnect).toBe('lossy');
    await h.selectTerminalTab(t1.tabId);
    await expect(h.bar('reconnect notice')).toHaveText('Reconnected; earlier output was not kept');
    expect((await h.snap(l1!.id)).first, 'the buffer starts on a whole line').toBe('y');

    await h.selectTerminalTab(t2.tabId);
    test.info().annotations.push({ type: 'topReconnect', description: String(l2!.reconnect) });
    const frame = JSON.stringify((await h.snap(l2!.id)).screen);
    const shownAt = Date.now();
    // Within top's own period (one second, plus its sampling time, which exceeds half a second under load).
    await expect.poll(async () => JSON.stringify((await h.snap(l2!.id)).screen), { timeout: 3_000, intervals: [100], message: 'top repaints' }).not.toBe(frame);
    test.info().annotations.push({ type: 'topRepaintMs', description: String(Date.now() - shownAt) });
    await h.type(l2!.id, 'q');
  });
});

test('floods without loss while the page stays responsive', async ({ maws }) => {
  test.setTimeout(600_000);
  const within = latencyBudgets();
  const h = await harnessOf(maws);
  const { tabId, id } = await h.addTerminal();
  // UX2 docks an empty surface stack, so load's pre-creation maximize cannot calibrate this workload. Expand only
  // after Terminal exists, and again after the cards hide it. The partial FOX line plus the longest marker needs 62 cols.
  const calibrateWidth = async () => {
    // the region's controls end the side column's first strip (UX wave U8b), outside the terminal's body
    const maximize = sideColumn(h.page).getByRole('button', { name: 'Expand surface', exact: true });
    if (await maximize.count()) await maximize.click();
    await expect(sideColumn(h.page).getByRole('button', { name: 'Restore surface', exact: true })).toBeVisible();
    await expect.poll(async () => (await h.snap(id)).cols, { message: 'the full W1 marker fits its final output row' }).toBeGreaterThanOrEqual(62);
  };
  await h.prompt(id);
  await calibrateWidth();
  // A prompt without a clock or a duration, so `true` and the workload differ only by the workload's output.
  await h.run(id, 'exec /bin/bash --norc --noprofile');
  await sleep(800);
  await h.run(id, "PS1='$ '; clear");
  await h.idle(id, 800);

  await guarded(h, async () => {
    // `head -c` cuts the last fox line short, so each run's marker ends that line.
    const ends = (marker: string) =>
      expect
        .poll(async () => (await h.snap(id)).screen.some((line) => line.trimEnd().endsWith(marker) && !line.includes('echo')), { timeout: 120_000, message: `${marker} ends W1` })
        .toBe(true);
    const pausedSeen = () => h.call<boolean>('terminals', 'pausedSeen', id);

    // W1 with its tab shown. The renderer mostly keeps up, and the pty pauses in one to a few episodes of 10 to 35 ms
    // per run, which a sampler on a loaded machine can miss: recorded, not asserted.
    await h.run(id, `${FOX}; echo W1-$((6*7))`);
    await ends('W1-42');
    test.info().annotations.push({ type: 'pausedSeenVisible', description: String(await pausedSeen()) });
    await h.idle(id, 500);

    // W1 again with its surface hidden from its first byte: the session cards are shown before the command is written
    // to the pty (through `pty.write`, which needs no focus), and a hidden terminal acknowledges at most 256 KiB per
    // 250 ms, so the host must pause the pty at the high watermark and hold it paused between ticks. Waited for while
    // hidden (the output reaches the watermark in about a second on a quiet machine, later under load).
    await h.call('terminals', 'resetPausedSeen', id); // this phase proves its own pause, not the visible run's
    expect(await pausedSeen()).toBe(false);
    await showSessionCards(h.page);
    await expect.poll(async () => (await h.info(id))!.visible, { message: 'the terminal is hidden' }).toBe(false);
    await h.run(id, `${FOX}; echo W1-HIDDEN-$((6*7))`);
    await expect.poll(pausedSeen, { timeout: 30_000, message: "W1's fox line pauses the pty at the high watermark" }).toBe(true);
    await h.selectTerminalTab(tabId);
    await calibrateWidth();
    await ends('W1-HIDDEN-42');
    await h.idle(id, 500);

    // The command is typed and its echo counted before Enter, so the delta is the output, the Enter's CR LF and the
    // next prompt.
    const measure = async (command: string, done: () => Promise<void>) => {
      await h.type(id, command);
      await h.idle(id, 500);
      const before = await h.counters(id);
      await h.type(id, '\r');
      await done();
      await h.idle(id, 1_000);
      const after = await h.counters(id);
      return { bytes: after.bytes - before.bytes, lineFeeds: after.lineFeeds - before.lineFeeds, carriageReturns: after.carriageReturns - before.carriageReturns };
    };
    const dTrue = await measure('true', async () => {});

    const ping = h.page.getByRole('button', { name: 'ping' });
    let clicks = 0;
    let pinging = true;
    const pinger = (async () => {
      while (pinging) {
        await ping.click();
        clicks++;
        await sleep(1_500);
      }
    })();
    const started = Date.now();
    const dW3 = await measure(W3, () =>
      expect
        .poll(
          async () => {
            const screen = (await h.snap(id)).screen.filter((line) => line.trim());
            return screen.includes('20000000') && screen.at(-1)!.startsWith('$');
          },
          { timeout: 540_000, intervals: [1_000], message: 'W3 ends' },
        )
        .toBe(true),
    );
    const seconds = (Date.now() - started) / 1000;
    pinging = false;
    await pinger;

    const outputBytes = dW3.bytes - dW3.carriageReturns - (dTrue.bytes - dTrue.carriageReturns);
    const lineFeeds = dW3.lineFeeds - dTrue.lineFeeds;
    const surplusCarriageReturns = dW3.carriageReturns - dTrue.carriageReturns - lineFeeds;
    const pings = await h.call<{ count: number; maxMs: number }>('terminals', 'pings');
    test.info().annotations.push(
      { type: 'W3', description: JSON.stringify({ seconds, mbps: Math.round((W3_OUTPUT_BYTES / seconds / 1e6) * 10) / 10, outputBytes, lineFeeds, surplusCarriageReturns, dTrue, dW3 }) },
      { type: 'pings', description: JSON.stringify({ clicks, ...pings }) },
    );
    expect(outputBytes, 'output bytes over `true`').toBe(W3_OUTPUT_BYTES);
    expect(lineFeeds, 'line feeds over `true`').toBe(W3_LINE_FEEDS);
    expect(surplusCarriageReturns).toBeGreaterThanOrEqual(0);

    const end = await h.snap(id);
    const output = end.screen.filter((line) => line.trim());
    expect(output.at(-2), 'the last line').toBe('20000000');
    expect(end.count).toBe(SCROLLBACK + end.rows);
    expect(pings.count, 'every Ping click registered').toBe(clicks);
    expect(clicks).toBeGreaterThan(0);
    within('pingMaxMs', pings.maxMs, 100, 'a click waits under 100 ms');
  });
});

test("keeps Enter and Escape from the app's request handlers", async ({ maws }) => {
  const h = await harnessOf(maws);
  const { page } = maws;
  const counts = () => h.call<{ accept: number; decline: number; tabNext: number }>('keys', 'counts');
  const { id } = await h.addTerminal();
  await h.prompt(id);

  await page.getByLabel('fake request card').focus();
  await page.keyboard.press('Enter');
  expect(await counts()).toMatchObject({ accept: 1, decline: 0 });

  await h.run(id, 'cat -v');
  await sleep(300);
  await page.locator(`[data-terminal-id="${id}"] textarea`).focus();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await h.lines(id)).filter((line) => line.trim() === '^[').length, { message: 'the echo and cat’s line' }).toBe(2);
  expect(await counts()).toMatchObject({ accept: 1, decline: 0 });

  await page.keyboard.press('Control+Tab');
  expect((await counts()).tabNext).toBe(1);
  await h.type(id, '\x03');
});

test('copies a selection and opens links externally', async ({ maws }) => {
  const h = await harnessOf(maws);
  const { app, page } = maws;
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as { __opened?: string[] }).__opened = opened;
    shell.openExternal = async (url: string) => void opened.push(url);
  });
  const opened = () => app.evaluate(() => [...((globalThis as { __opened?: string[] }).__opened ?? [])]);
  const { id } = await h.addTerminal();
  await h.prompt(id);

  // Two wrapped rows, selected by a drag, copied with ⌘C, pasted into the page's text field.
  await h.run(id, `clear; printf '%s\\n' "$(printf 'wrap%.0s' $(seq 1 60))"`);
  await h.idle(id);
  const wrapped = await h.snap(id);
  const row = wrapped.screen.findIndex((line) => line.startsWith('wrapwrap'));
  expect(row).toBeGreaterThanOrEqual(0);
  const from = await h.cellPoint(id, 2, row);
  const to = await h.cellPoint(id, 20, row + 1);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  // Waited for: under load the renderer may take the drag's last moves after the release has returned.
  await expect.poll(async () => (await h.call<string>('terminals', 'selection', id)).length, { message: 'the selection spans two rows' }).toBeGreaterThan(wrapped.cols);
  const selection = await h.call<string>('terminals', 'selection', id);
  // The clipboard steps, on the Mac's one pasteboard: nothing else may copy while they run, and what it held before is
  // written back after them while it still holds one of their texts.
  await withNativeClipboard(app, [selection, 'echo PASTED-$((6*7))'], async () => {
    await page.keyboard.press('Meta+KeyC');
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(selection);
    await page.getByLabel('paste target').click();
    await page.keyboard.press('Meta+KeyV');
    await expect(page.getByLabel('paste target')).toHaveValue(selection);

    // ⌘V into the shell pastes (bracketed, as zsh asks), and Enter runs it.
    await app.evaluate(({ clipboard }) => clipboard.writeText('echo PASTED-$((6*7))'));
    await page.locator(`[data-terminal-id="${id}"] .xterm-screen`).click();
    await page.keyboard.press('Meta+KeyV');
    // read as written: a long prompt wraps the command across rows (UX wave U8b, Addendum 5)
    await expect.poll(async () => logicalLines(await h.snap(id)).some((line) => line.includes('echo PASTED-$((6*7))'))).toBe(true);
    await h.type(id, '\r');
    await h.expectLine(id, 'PASTED-42');
  });

  // ⌘A selects the terminal's buffer and the shell echoes nothing. xterm selects on the keydown but leaves the event
  // uncancelled (@xterm/xterm 6.0.0, `CoreBrowserTerminal._keyDown`: a select-all result has no key, so it returns
  // before its cancel), so on macOS the unhandled ⌘A reaches the application menu's Select All too, whose click below
  // selects the same buffer again. Playwright's keys do not pass the native menu.
  await h.idle(id);
  const quiet = await h.counters(id);
  await page.keyboard.press('Meta+KeyA');
  await expect.poll(() => h.call<string>('terminals', 'selection', id)).toContain('PASTED-42');
  await sleep(300);
  expect((await h.counters(id)).bytes, 'the shell echoed nothing').toBe(quiet.bytes);

  // Edit ▸ Select All (the menu's own item, sitting finding 2026-09-30), clicked in main as the native menu calls it:
  // with the terminal focused it selects the buffer, which the `selectAll` role it replaced never did, and the shell
  // echoes nothing; with a text field focused it selects the field's text, as the role did.
  const selectAllFromMenu = () =>
    app.evaluate(({ Menu }) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById('edit.selectAll');
      item?.click();
      return item != null;
    });
  await page.locator(`[data-terminal-id="${id}"] .xterm-screen`).click();
  await expect.poll(() => h.call<string>('terminals', 'selection', id), { message: 'a click clears the selection' }).toBe('');
  expect(await selectAllFromMenu(), 'the menu has Edit ▸ Select All').toBe(true);
  await expect.poll(() => h.call<string>('terminals', 'selection', id)).toContain('PASTED-42');
  await sleep(300);
  expect((await h.counters(id)).bytes, 'the shell echoed nothing').toBe(quiet.bytes);
  const field = page.getByLabel('paste target');
  await field.click();
  await selectAllFromMenu();
  await expect.poll(() => field.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, selection.length]);

  // An OSC 8 link and a bare URL: a plain click opens nothing, a ⌘-click opens each through main.
  await h.run(id, `clear; printf '\\e]8;;https://example.com\\e\\\\example\\e]8;;\\e\\\\\\n'; printf 'https://example.org\\n'`);
  await h.idle(id);
  const screen = (await h.snap(id)).screen;
  const osc8Row = screen.findIndex((line) => line.trim() === 'example');
  const bareRow = screen.findIndex((line) => line.trim() === 'https://example.org');
  expect([osc8Row, bareRow].every((r) => r >= 0)).toBe(true);
  const click = async (row: number, col: number, meta: boolean) => {
    const point = await h.cellPoint(id, col, row);
    await page.mouse.move(point.x - 3, point.y);
    await page.mouse.move(point.x, point.y); // the link provider needs a hover before the click
    await sleep(200);
    if (meta) await page.keyboard.down('Meta');
    await page.mouse.click(point.x, point.y);
    if (meta) await page.keyboard.up('Meta');
    await sleep(300);
  };
  await click(osc8Row, 2, false);
  await click(bareRow, 4, false);
  expect(await opened(), 'a plain click opens nothing').toEqual([]);
  await click(osc8Row, 2, true);
  await expect.poll(opened).toEqual(['https://example.com']);
  await click(bareRow, 4, true);
  await expect.poll(opened).toEqual(['https://example.com', 'https://example.org']);
});

test('recolours on theme change without literals', async ({ maws }) => {
  const h = await harnessOf(maws);
  const { app, page } = maws;
  const { id } = await h.addTerminal();
  await h.prompt(id);
  await guarded(h, async () => {
    await h.run(id, `clear; printf 'RB\\e[41m    \\e[44m    \\e[0m\\n'`);
    await h.idle(id);
  });
  const drawn = await h.snap(id);
  const row = drawn.screen.findIndex((line) => line.trimEnd() === 'RB');
  expect(row).toBeGreaterThanOrEqual(0);
  // An empty cell: on the last row under RB whose text is empty, whatever rows the prompt took (UX wave U8b, Addendum 5)
  const empty = drawn.screen.findLastIndex((line, at) => at > row && line === '');
  expect(empty, 'an empty row under RB').toBeGreaterThan(row);

  // The pixels the terminal drew in a red-background cell, a blue-background cell and an empty cell, against the
  // current theme's `--term-*` tokens.
  const sample = async () => {
    const points = { red: await h.cellPoint(id, 3, row), blue: await h.cellPoint(id, 7, row), background: await h.cellPoint(id, 20, empty) };
    const drawn: Record<string, number[]> = {};
    for (const [name, point] of Object.entries(points)) {
      drawn[name] = await app.evaluate(async ({ BrowserWindow }, { x, y }) => {
        const image = await BrowserWindow.getAllWindows()[0]!.webContents.capturePage({ x: Math.round(x), y: Math.round(y), width: 1, height: 1 });
        const bgra = image.toBitmap();
        return [bgra[2]!, bgra[1]!, bgra[0]!];
      }, point);
    }
    // Each token resolved by the page's own CSS (a probe element coloured `var(--token)`).
    const tokens = await page.evaluate(() => {
      const rgb = (name: string) => {
        const probe = document.createElement('span');
        probe.style.color = `var(${name})`;
        document.body.append(probe);
        const channels = getComputedStyle(probe).color.match(/\d+/g)!.slice(0, 3).map(Number);
        probe.remove();
        return channels;
      };
      return { theme: document.documentElement.dataset.theme, red: rgb('--term-ansi-red'), blue: rgb('--term-ansi-blue'), background: rgb('--term-bg') };
    });
    return { drawn, tokens };
  };
  const close = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) <= 3);
  const matches = (s: Awaited<ReturnType<typeof sample>>) => ['red', 'blue', 'background'].every((name) => close(s.drawn[name]!, s.tokens[name as 'red']));

  const light = await sample();
  expect(light.tokens.theme).toBe('light');
  expect(matches(light), `light: ${JSON.stringify(light)}`).toBe(true);

  await page.getByRole('button', { name: /^theme:/ }).click();
  await expect.poll(async () => matches(await sample()), { timeout: 5_000, message: 'recoloured to the dark tokens' }).toBe(true);
  const dark = await sample();
  expect(dark.tokens.theme).toBe('dark');
  expect(close(dark.drawn.background!, light.drawn.background!), 'the background changed').toBe(false);
  expect(close(dark.drawn.red!, light.drawn.red!), 'ANSI red changed').toBe(false);

  await page.getByRole('button', { name: /^theme:/ }).click();
  await expect.poll(async () => matches(await sample()), { timeout: 5_000, message: 'back to the light tokens' }).toBe(true);
  expect(await h.info(id), 'no reload: the same terminal').toMatchObject({ status: 'running' });
  expect(maws.consoleErrors(), 'no CSP refusal or other console error').toEqual([]);
});

test('falls back to the DOM renderer on context loss and returns to WebGL on next show', async ({ maws }) => {
  const h = await harnessOf(maws);
  const { tabId, id } = await h.addTerminal();
  await h.prompt(id);
  await guarded(h, async () => {
    await h.run(id, 'echo BEFORE-LOSS-$((6*7))');
    await h.expectLine(id, 'BEFORE-LOSS-42');
    expect((await h.info(id))!.acceleration).toBe('webgl');

    const lostAt = Date.now();
    await h.call('terminals', 'simulateContextLoss', id);
    await expect.poll(async () => (await h.info(id))!.acceleration, { timeout: 4_000, intervals: [50] }).toBe('dom');
    test.info().annotations.push({ type: 'domAfterMs', description: String(Date.now() - lostAt) });
    expect(await h.hasLine(id, 'BEFORE-LOSS-42'), 'the buffer is intact').toBe(true);
    await h.run(id, 'echo AFTER-LOSS-$((6*7))');
    await h.expectLine(id, 'AFTER-LOSS-42');

    await showSessionCards(h.page);
    await h.selectTerminalTab(tabId);
    await expect.poll(async () => (await h.info(id))!.acceleration, { timeout: 3_000 }).toBe('webgl');

    // hiding gives the context up by losing it (ticket 1049), which is no loss to report, now or when the addon's three
    // seconds for a lost context are over
    await showSessionCards(h.page);
    await expect.poll(async () => (await h.info(id))!.acceleration).toBe('dom');
    await h.selectTerminalTab(tabId);
    await expect.poll(async () => (await h.info(id))!.acceleration, { timeout: 3_000 }).toBe('webgl');
    await sleep(3_500);
    expect((await h.info(id))!.acceleration).toBe('webgl');
  });
});

test('openTerminal runs the attach command', async ({ maws }) => {
  const within = latencyBudgets();
  const h = await harnessOf(maws);
  const { page } = maws;
  const { A, B } = await h.sessions();
  const openTerminal = (appSessionId: string, cwd: string, command: string) =>
    page.evaluate(
      ([appSessionId, cwd, command]) =>
        (window as unknown as { openTerminal(init: { appSessionId: string; cwd: string; command: string }): string }).openTerminal({ appSessionId, cwd, command }),
      [appSessionId, cwd, command] as const,
    );
  // Quoted: unquoted, the shell reads `\n` as `n` and the line would end `MAWS_ATTACH_OKn` with no newline.
  const attach = async (marker: string): Promise<{ id: TerminalId; ms: number }> => {
    const opened = Date.now();
    const tabId = await openTerminal(A, DIR_A, `printf '${marker}\\n'`);
    const tab = (await h.tabs()).find((t) => t.id === tabId)!;
    expect(tab).toMatchObject({ toolId: 'terminal', selected: true });
    await untilLine(h, tab.terminalId!, marker);
    const ms = Date.now() - opened;
    await expect
      .poll(async () => {
        const lines = await h.lines(tab.terminalId!);
        const at = lines.findIndex((line) => line.trim() === marker);
        return lines.slice(at + 1).some((line) => line.trim() !== '');
      }, { message: 'a prompt after it' })
      .toBe(true);
    return { id: tab.terminalId!, ms };
  };
  // As in the first test: the first attach after launch within three seconds (logged), one in the running app within two.
  await hostReady(h);
  const cold = await attach('MAWS_ATTACH_OK');
  within('coldAttachMs', cold.ms, 3_000, 'the first attach after launch runs within three seconds');
  const warm = await attach('MAWS_ATTACH_AGAIN');
  within('attachMs', warm.ms, 2_000, 'the attach command runs within two seconds');

  // For a session other than the one shown: it opens in that session's space and does not bring it forward (session tabs,
  // 2026-12-22, Binding 6); going to the session shows it, the new tab selected, its command run.
  expect(await h.call<string>('panel', 'session')).toBe(A);
  const otherTabId = await openTerminal(B, DIR_B, "printf 'MAWS_ATTACH_B\\n'");
  expect(await h.call<string>('panel', 'session'), 'the session shown stays shown').toBe(A);
  await expect(h.tab(otherTabId), 'nothing of it in the session shown').toHaveCount(0);
  await page.getByRole('group', { name: 'session' }).getByRole('button', { name: 'Session B' }).click();
  await expect(page.getByRole('group', { name: 'session' }).getByRole('button', { name: 'Session B' })).toHaveAttribute('aria-pressed', 'true');
  await expect(h.tab(otherTabId)).toBeVisible();
  await expect(h.tab(otherTabId).getByRole('tab')).toHaveAttribute('aria-selected', 'true');
  const other = (await h.tabs()).find((t) => t.id === otherTabId)!;
  await expect(page.locator(`[data-terminal-id="${other.terminalId}"]`), 'its terminal is mounted on screen').toBeVisible();
  await h.expectLine(other.terminalId!, 'MAWS_ATTACH_B', 5_000);
  expect(await h.info(other.terminalId!)).toMatchObject({ cwd: DIR_B, visible: true });
});

// ---- UX wave U6b-5a: "Attach selection to chat" ----------------------------------------------------------------------
// (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, §I; B2, B3 and B4.) The `#panel` page draws no
// composer for a session, so these scenes run the product itself over indexed sessions (`support/maws-tools.ts`'s scene:
// the replay transport, a scratch config home), each in its own launch, with real login shells. The terminal draws on a
// canvas, so its lines are read through the page's terminals seam (`window.__maws_terminals`). Each command clears the
// screen first, so what it prints is the first row's one word; a double click selects that word alone, as a hand does,
// and the terminal's menu is opened on that row, where it has room below it inside the panel: on the word (a right click
// inside a selection keeps it) or on the row's empty half (a right click on blank cells selects nothing; xterm's
// right-click word selection takes only a word). Each scene waits on the composer's pasted chip, whose title is the
// block's whole text, and the line's text; "nothing was sent" is read from the session's events, the transcript's
// source, with a send at the scene's end as the control.

type SeamWindow = { __maws_terminals?: { lines(id: string): string[] | null } };
const seamLines = (page: Page, id: string) => page.evaluate((tid) => (window as unknown as SeamWindow).__maws_terminals?.lines(tid) ?? null, id);

// The Terminal surface's terminal in view, once its shell has drawn a prompt.
async function shownTerminal(page: Page): Promise<string> {
  await openSurface(page, 'Terminal');
  const element = surface(page, 'terminal').locator('[data-terminal-id]:visible');
  await expect(element).toHaveCount(1, { timeout: 15_000 });
  const id = (await element.getAttribute('data-terminal-id'))!;
  await expect.poll(async () => (await seamLines(page, id))?.some((line) => line.trim() !== '') ?? false, { timeout: 15_000, message: 'a prompt' }).toBe(true);
  return id;
}

const screenOf = (page: Page, id: string) => page.locator(`[data-terminal-id="${id}"] .xterm-screen`);

// A command typed into the terminal through the page's keys (the screen clicked first, which focuses it and clears any
// selection), and the line it prints awaited.
async function runIn(page: Page, id: string, command: string, prints: string): Promise<void> {
  await screenOf(page, id).click();
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await seamLines(page, id))?.some((line) => line.trim() === prints) ?? false, { timeout: 10_000, message: `a line reading ${prints}` }).toBe(true);
}

// A point on the screen's first row: on the word a command printed there after `clear` (its third cell), or on the
// row's empty half.
async function firstRow(page: Page, id: string, on: 'word' | 'blank'): Promise<{ x: number; y: number }> {
  const box = (await screenOf(page, id).boundingBox())!;
  return { x: on === 'word' ? box.x + 20 : box.x + box.width / 2, y: box.y + 5 };
}

// The word on the first row, selected by a double click, and nothing else.
async function selectPrinted(page: Page, id: string): Promise<void> {
  const at = await firstRow(page, id, 'word');
  await page.mouse.dblclick(at.x, at.y);
}

// The terminal's own menu, opened by a right click on the first row, every item of it inside the panel.
async function terminalMenu(page: Page, id: string, on: 'word' | 'blank'): Promise<Locator> {
  const at = await firstRow(page, id, on);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  const opened = surface(page, 'terminal').getByRole('menu', { name: 'terminal' });
  await expect(opened).toBeVisible();
  await expect(opened.getByRole('menuitem', { name: 'Attach selection to chat' })).toBeInViewport({ ratio: 1 });
  return opened;
}

// A pasted chip's text: the start of it is the chip's tip (board ticket 815), read under the pointer so the composer
// keeps the keyboard; the pointer leaves after, closing it.
async function pastedText(page: Page, chip: Locator): Promise<string> {
  await chip.getByRole('button').hover();
  const tip = page.getByRole('tooltip').last();
  await expect(tip).toBeAttached();
  const text = (await tip.textContent()) ?? '';
  await page.mouse.move(1, 1);
  return text;
}
const userSends = async (s: Scene, id: string) => ofKind(await s.events(id), 'user.message').filter((event) => !event.isReplay).length;

test('Attach selection to chat: the menu’s fifth item attaches the selection and Edit ▸ Attach the screen when none, each as one block in the session’s composer, which has the keyboard; nothing is sent until Enter', async () => {
  test.setTimeout(120_000);
  await scene({ titles: ['Attach alpha'], label: 'u6b5-attach' }, async (s) => {
    const { page } = s;
    const id = s.ids[0]!;
    await launchReady(page, id, turnsJournal(s.scratch.root, 'u6b5-attach', 1), { cwd: s.repo });
    await show(s, id);
    const box = s.pane.locator(`[data-composer="${await addressed(page, id)}"]`).getByRole('textbox', { name: 'Message' });
    const chips = box.locator('[data-pasted="text"]');
    const terminal = await shownTerminal(page);
    await runIn(page, terminal, "clear; printf 'attach-%s\\n' first", 'attach-first');

    // B3, the menu's half: with nothing selected its fifth item is drawn disabled, after a separator
    const unselected = await terminalMenu(page, terminal, 'blank');
    await expect(unselected.getByRole('menuitem')).toHaveText(['Copy', 'Paste', 'Select all', 'Clear', 'Attach selection to chat']);
    await expect(unselected.getByRole('separator')).toHaveCount(1);
    await expect(unselected.getByRole('menuitem', { name: 'Attach selection to chat' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(unselected).toHaveCount(0);

    // B2: a selection, attached from the menu, is one block in this session's composer, which takes the keyboard; the
    // block is the selection alone, not the screen it was chosen from
    await selectPrinted(page, terminal);
    const selected = await terminalMenu(page, terminal, 'word');
    await expect(selected.getByRole('menuitem', { name: 'Attach selection to chat' })).toBeEnabled();
    await selected.getByRole('menuitem', { name: 'Attach selection to chat' }).click();
    await expect(chips).toHaveCount(1);
    expect(await pastedText(page, chips.first())).toBe('attach-first');
    await expect(box, 'the composer has the keyboard').toBeFocused();

    // B3: with nothing selected, Edit ▸ Attach selection to chat attaches what the screen shows, a second block. The
    // click that types the command clears the selection; the menu's item, drawn disabled, says none is left, and a
    // click on blank cells gives the terminal the keyboard back without choosing any.
    await runIn(page, terminal, "clear; printf 'attach-%s\\n' second third", 'attach-third');
    const cleared = await terminalMenu(page, terminal, 'blank');
    await expect(cleared.getByRole('menuitem', { name: 'Attach selection to chat' }), 'nothing is selected').toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(cleared).toHaveCount(0);
    const blank = await firstRow(page, terminal, 'blank');
    await page.mouse.click(blank.x, blank.y);
    await expect.poll(() => s.maws.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('terminal.attachSelection')?.enabled ?? null), { message: 'Edit ▸ Attach selection to chat enabled while the terminal has the keyboard' }).toBe(true);
    await menu(s.maws.app, 'terminal.attachSelection');
    await expect(chips).toHaveCount(2);
    // the screen from its first row, both lines the command printed (the prompt after them, if drawn by then)
    expect(await pastedText(page, chips.nth(1))).toMatch(/^attach-second\nattach-third(\n|$)/);
    await expect(box).toBeFocused();

    // nothing was sent: no message of the person's among the session's events (what its transcript draws its rows from);
    // the control, a send, is read by the same reader
    expect(await userSends(s, id), 'no message sent by an attach').toBe(0);
    await page.keyboard.press('Enter');
    await expect.poll(() => userSends(s, id), { message: 'Enter sends the message, the two blocks with it' }).toBe(1);
    await expect(chips).toHaveCount(0);
  });
});

test('Attach selection to chat from a terminal kept open for every session, beside another session’s chat: Added to its session, whose box holds the block after a reload', async () => {
  test.setTimeout(120_000);
  await scene({ titles: ['Attach alpha', 'Attach beta'], label: 'u6b5-attach-pinned' }, async (s) => {
    const { page } = s;
    const [alpha, beta] = [s.ids[0]!, s.ids[1]!];
    await show(s, alpha);
    await pinSurfaceForSessions(page, 'Terminal');
    const terminal = await shownTerminal(page);
    await runIn(page, terminal, "clear; printf 'attach-%s\\n' pinned", 'attach-pinned');

    // beside beta's chat: alpha's composer is mounted nowhere, so the block goes to alpha's stored draft
    await show(s, beta);
    expect(await shownTerminal(page), 'the same terminal, kept for every session').toBe(terminal);
    await selectPrinted(page, terminal);
    await (await terminalMenu(page, terminal, 'word')).getByRole('menuitem', { name: 'Attach selection to chat' }).click();
    await expect(page.getByRole('region', { name: /^Notifications/ }), 'the line names the terminal’s session').toContainText('Added to Attach alpha');
    const chipsOf = async (id: string) => s.pane.locator(`[data-composer="${await addressed(page, id)}"]`).getByRole('textbox', { name: 'Message' }).locator('[data-pasted="text"]');
    await expect(await chipsOf(beta), 'nothing in the chat on screen').toHaveCount(0);

    // the window reloaded before alpha is opened: its box holds the block (the control of the absence above)
    await page.reload();
    await expect(s.pane.locator(`[data-composer="${await addressed(page, beta)}"]`)).toBeVisible({ timeout: 20_000 });
    await show(s, alpha);
    const kept = await chipsOf(alpha);
    await expect(kept).toHaveCount(1, { timeout: 15_000 });
    expect(await pastedText(page, kept.first())).toBe('attach-pinned');
  });
});

// ---- UX wave U6b-5b: zoom (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5b-zoom.md, §I; the child's probe 3) ----------
// The window zoomed to 125 % by View's items (support/zoom.ts): the terminal's grid refits to the smaller room the
// window's CSS pixels now give it, and the pty is told: what `stty size` prints (the pty's own size) has the columns of
// the emulator's grid, read as the length of the first row a 600-character line wraps to, and fewer rows and columns
// than at 100 %. Each read is a command typed into the shell, retried until the pty has the grid's size. Then a word the
// shell prints, double-clicked where it is drawn, is the selection: Attach selection to chat makes it the composer's
// block, the selection's text.
type Grid = { pty: { rows: number; cols: number }; emulator: number };
async function gridOf(page: Page, id: string, mark: string): Promise<Grid | null> {
  await screenOf(page, id).click();
  await page.keyboard.type(`clear; printf 'grid-${mark} %s\\n' "$(stty size)"; printf '%0600d\\n' 0`);
  await page.keyboard.press('Enter');
  const said = new RegExp(`^grid-${mark} (\\d+) (\\d+)$`);
  let grid: Grid | null = null;
  await expect
    .poll(
      async () => {
        const lines = (await seamLines(page, id)) ?? [];
        for (let at = lines.length - 2; at >= 0; at--) {
          const sized = said.exec(lines[at]!.trim());
          if (sized === null) continue;
          const zeros = lines[at + 1]!.trim();
          if (!/^0+$/.test(zeros)) return false;
          grid = { pty: { rows: Number(sized[1]), cols: Number(sized[2]) }, emulator: zeros.length };
          return true;
        }
        return false;
      },
      { timeout: 10_000, message: `the grid's read ${mark}` },
    )
    .toBe(true);
  return grid;
}

test('zoom: the grid refits and a selection is under the pointer at 125 %', async () => {
  test.setTimeout(120_000);
  await scene({ titles: ['Zoom alpha'], label: 'u6b5b-zoom' }, async (s) => {
    const { page } = s;
    const id = s.ids[0]!;
    await launchReady(page, id, turnsJournal(s.scratch.root, 'u6b5b-zoom', 1), { cwd: s.repo });
    await show(s, id);
    const box = s.pane.locator(`[data-composer="${await addressed(page, id)}"]`).getByRole('textbox', { name: 'Message' });
    const terminal = await shownTerminal(page);
    // The sidebar is folded in both readings: at 125 % this window has less room than the sidebar is kept in, and the
    // width it gives back would hide that the column has fewer characters.
    await page.getByRole('banner').getByRole('button', { name: 'Toggle sidebar', exact: true }).click();
    await expect(page.locator('[data-region="sidebar"]')).toHaveAttribute('inert', '');
    let read = 0;
    let before = (await gridOf(page, terminal, `actual${++read}`))!;
    await expect(async () => {
      const last = before;
      before = (await gridOf(page, terminal, `actual${++read}`))!;
      expect(before, 'the grid has settled').toEqual(last);
    }).toPass({ timeout: 30_000 });
    expect(before.pty.cols, `at 100 % the pty has the grid's columns: ${JSON.stringify(before)}`).toBe(before.emulator);

    await zoomTo(s.maws.app, page, 1.25);
    let reads = 0;
    let after: Grid | null = null;
    await expect(async () => {
      after = (await gridOf(page, terminal, `zoomed${++reads}`))!;
      expect(after.pty.cols, `at 125 % the pty has the grid's columns: ${JSON.stringify(after)}`).toBe(after.emulator);
      expect(after.pty.cols, 'fewer columns than at 100 %').toBeLessThan(before.pty.cols);
      expect(after.pty.rows, 'fewer rows than at 100 %').toBeLessThan(before.pty.rows);
    }).toPass({ timeout: 30_000 });
    test.info().annotations.push({ type: 'zoom: the grid', description: JSON.stringify({ before, after }) });

    await runIn(page, terminal, "clear; printf 'zoomed-%s\\n' 125", 'zoomed-125');
    await selectPrinted(page, terminal);
    await (await terminalMenu(page, terminal, 'word')).getByRole('menuitem', { name: 'Attach selection to chat' }).click();
    const chips = box.locator('[data-pasted="text"]');
    await expect(chips).toHaveCount(1);
    expect(await pastedText(page, chips.first()), 'the word under the pointer is the selection').toBe('zoomed-125');
    await zoomTo(s.maws.app, page, 1);
  });
});

// W14: real-pane takeover through the product confirm.
import "./terminal-take-over";

// C9's end-to-end: the built app with the real renderer, the real PTY host and real login shells, under MAWS_HARNESS=1.
// Two scenes run on the `#panel` harness page: a terminal's life in one launch, and a page reload's replay. The third runs
// the product itself. What the registry, the replay, the Terminal tool or the PTY host's table hold in unit and
// integration tests is not walked again here.
// Commands are typed into a terminal through `pty.write` (the harness's `terminals.type`), exactly the bytes a
// keystroke would send; Playwright's keyboard is used only where the key path itself is under test. While a test
// neither types nor scrolls through Playwright, the page's input guard cancels and counts physical wheel and key events
// (the owner's trackpad reaches Playwright's window on this Mac), and the count is reported as an annotation. The
// clipboard steps drive the Mac's one pasteboard, so a run needs it to itself while they run (they take it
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
import { hideSideColumn, openSurface, sideColumn, surface } from './support/shell';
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

  call<T>(namespace: 'panel' | 'terminals', method: string, ...args: unknown[]): Promise<T> {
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

  async addTerminal(): Promise<{ tabId: string; id: TerminalId }> {
    const before = new Set((await this.tabs()).map((tab) => tab.id));
    await openSurface(this.page, 'Terminal');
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

// One terminal's life, in one launch: each step stands on the last one's, and the PTY host is killed last.
test('a login shell in the session’s directory with the terminal environment; it runs on while its surface is hidden and draws on after the GPU context is lost; openTerminal runs its command; ⌘C, ⌘V and a ⌘-click on a link; and New terminal after the PTY host dies', async ({ maws }) => {
  test.setTimeout(120_000);
  const h = await harnessOf(maws);
  const { app, page } = maws;
  const { tabId, id } = await h.addTerminal();
  await h.prompt(id);

  await test.step('the shell: its directory, its environment, a login shell over the scratch home', async () => {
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

  await test.step('hidden, its process and its buffer go on; shown again, the same shell with every line', async () => {
    const { pid } = (await h.info(id))!;
    const lastNumber = async () => Math.max(0, ...(await h.lines(id)).map((line) => Number(/^line (\d+)$/.exec(line.trim())?.[1] ?? 0)));
    await guarded(h, async () => {
      await h.run(id, 'for i in $(seq 1 100000); do echo line $i; sleep 0.01; done');
      await expect.poll(lastNumber, { timeout: 5_000 }).toBeGreaterThan(20);
      await hideSideColumn(page); // the tab kept, its surface off the screen
      await expect(page.locator(`[data-terminal-id="${id}"]`), 'the hidden surface is unmounted').toHaveCount(0);
      expect(await h.info(id)).toMatchObject({ visible: false, status: 'running' });
      const hidden = await lastNumber();
      await expect.poll(lastNumber, { timeout: 5_000, message: 'the loop prints on while hidden' }).toBeGreaterThan(hidden + 20);
      await h.selectTerminalTab(tabId);
      await expect(page.locator(`[data-terminal-id="${id}"]`)).toHaveCount(1);
      expect(await h.info(id)).toMatchObject({ visible: true, status: 'running', pid });
      const lines = new Set((await h.lines(id)).map((line) => line.trim()));
      expect(Array.from({ length: hidden + 20 }, (_, i) => `line ${i + 1}`).filter((line) => !lines.has(line)), 'nothing printed before or behind the hiding is missing').toEqual([]);
    });
    await h.type(id, '\x03');
  });

  // the addon waits up to three seconds for the browser to restore a lost context before it says the loss
  await test.step('the GPU context lost: the DOM renderer takes over, the buffer intact', async () => {
    await expect.poll(async () => (await h.info(id))!.acceleration, { message: 'WebGL again once shown' }).toBe('webgl');
    await h.call('terminals', 'simulateContextLoss', id);
    await expect.poll(async () => (await h.info(id))!.acceleration, { timeout: 10_000 }).toBe('dom');
    await guarded(h, async () => {
      await h.run(id, 'echo AFTER-LOSS-$((6*7))');
      await h.expectLine(id, 'AFTER-LOSS-42');
    });
    expect(await h.hasLine(id, 'line 1'), 'the buffer is intact').toBe(true);
  });

  // C10's attach path. Quoted: unquoted, the shell reads `\n` as `n` and the line would end `MAWS_ATTACH_OKn` with no newline.
  const attached = await test.step('openTerminal opens a tab that runs its command and leaves a shell', async () => {
    const opened = await page.evaluate(
      ([appSessionId, cwd, command]) =>
        (window as unknown as { openTerminal(init: { appSessionId: string; cwd: string; command: string }): string }).openTerminal({ appSessionId, cwd, command }),
      [(await h.sessions()).A, DIR_A, "printf 'MAWS_ATTACH_OK\\n'"] as const,
    );
    const tab = (await h.tabs()).find((t) => t.id === opened)!;
    expect(tab).toMatchObject({ toolId: 'terminal', selected: true });
    await h.expectLine(tab.terminalId!, 'MAWS_ATTACH_OK', 15_000);
    await expect
      .poll(async () => {
        const lines = await h.lines(tab.terminalId!);
        return lines.slice(lines.findIndex((line) => line.trim() === 'MAWS_ATTACH_OK') + 1).some((line) => line.trim() !== '');
      }, { timeout: 15_000, message: 'a prompt after it' })
      .toBe(true);
    await h.idle(tab.terminalId!);
    return tab.terminalId!;
  });

  await test.step('a selection dragged over two rows is copied with ⌘C, ⌘V pastes into the shell', async () => {
    await h.run(attached, `clear; printf '%s\\n' "$(printf 'wrap%.0s' $(seq 1 60))"`);
    await h.idle(attached);
    const wrapped = await h.snap(attached);
    const row = wrapped.screen.findIndex((line) => line.startsWith('wrapwrap'));
    expect(row).toBeGreaterThanOrEqual(0);
    const from = await h.cellPoint(attached, 2, row);
    const to = await h.cellPoint(attached, 20, row + 1);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    // Waited for: under load the renderer may take the drag's last moves after the release has returned.
    await expect.poll(async () => (await h.call<string>('terminals', 'selection', attached)).length, { message: 'the selection spans two rows' }).toBeGreaterThan(wrapped.cols);
    const selection = await h.call<string>('terminals', 'selection', attached);
    await withNativeClipboard(app, [selection, 'echo PASTED-$((6*7))'], async () => {
      await page.keyboard.press('Meta+KeyC');
      await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(selection);
      await app.evaluate(({ clipboard }) => clipboard.writeText('echo PASTED-$((6*7))'));
      await page.locator(`[data-terminal-id="${attached}"] .xterm-screen`).click();
      await page.keyboard.press('Meta+KeyV');
      // read as written: a long prompt wraps the command across rows (UX wave U8b, Addendum 5)
      await expect.poll(async () => logicalLines(await h.snap(attached)).some((line) => line.includes('echo PASTED-$((6*7))')), { message: 'the pasted text stands at the prompt' }).toBe(true);
      await h.type(attached, '\r');
      await h.expectLine(attached, 'PASTED-42');
    });
  });

  await test.step('a plain click on a link opens nothing, a ⌘-click opens it through main', async () => {
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as { __opened?: string[] }).__opened = opened;
      shell.openExternal = async (url: string) => void opened.push(url);
    });
    const opened = () => app.evaluate(() => [...((globalThis as { __opened?: string[] }).__opened ?? [])]);
    await h.run(attached, `clear; printf '\\e]8;;https://example.com\\e\\\\example\\e]8;;\\e\\\\\\n'`);
    await h.idle(attached);
    const row = (await h.snap(attached)).screen.findIndex((line) => line.trim() === 'example');
    expect(row).toBeGreaterThanOrEqual(0);
    const click = async (meta: boolean) => {
      const point = await h.cellPoint(attached, 2, row);
      await page.mouse.move(point.x - 3, point.y);
      await page.mouse.move(point.x, point.y); // the link provider needs a hover before the click
      await sleep(200);
      if (meta) await page.keyboard.down('Meta');
      await page.mouse.click(point.x, point.y);
      if (meta) await page.keyboard.up('Meta');
      await sleep(300);
    };
    await click(false);
    expect(await opened(), 'a plain click opens nothing').toEqual([]);
    await click(true);
    await expect.poll(opened).toEqual(['https://example.com']);
  });

  await test.step('the PTY host killed: the tab says its terminal is lost, and New terminal opens a shell once the host is back', async () => {
    const oldPid = (await h.info(attached))!.pid!;
    const host = await page.evaluate(() => window.maws.invoke('pty.hostState', undefined));
    if (!host.ok || host.value.pid === null) throw new Error(`pty.hostState: ${JSON.stringify(host)}`);
    await app.evaluate((_electron, pid) => process.kill(pid, 'SIGKILL'), host.value.pid);
    const status = h.bar('terminal status');
    await expect(status).toContainText('Terminal lost', { timeout: 10_000 });
    const again = status.getByRole('button', { name: 'New terminal' });
    await expect(again, 'enabled once the host is ready').toBeEnabled({ timeout: 10_000 });
    await again.click();
    await expect(status).toHaveCount(0);
    await h.prompt(attached);
    const info = (await h.info(attached))!;
    expect(info.status).toBe('running');
    expect(info.pid).not.toBe(oldPid);
    await guarded(h, async () => {
      await h.run(attached, 'pwd');
      await h.expectLine(attached, DIR_A);
    });
  });
});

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
    // maximized once Terminal exists, as the reload's `load()` leaves it: load's own maximize before the reload finds an
    // empty surface stack, which UX2 docks, and a maximized panel on this page is three rows shorter
    await h.call('panel', 'maximize', true);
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

// ---- UX wave U6b-5a: "Attach selection to chat" ----------------------------------------------------------------------
// (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, §I; B2 and B3.) The `#panel` page draws no
// composer for a session, so this scene runs the product itself over an indexed session (`support/maws-tools.ts`'s scene:
// the replay transport, a scratch config home), with real login shells. The terminal draws on a canvas, so its lines are
// read through the page's terminals seam (`window.__maws_terminals`). Each command clears the screen first, so what it
// prints is the first row's one word; a double click selects that word alone, as a hand does, and the terminal's menu is
// opened on it, where it has room below it inside the panel. The scene waits on the composer's pasted chip, whose tip is
// the block's text; "nothing was sent" is read from the session's events, the transcript's source, with a send as the
// control.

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

// A point on the word a command printed on the screen's first row after `clear`: its third cell.
async function printedWord(page: Page, id: string): Promise<{ x: number; y: number }> {
  const box = (await screenOf(page, id).boundingBox())!;
  return { x: box.x + 20, y: box.y + 5 };
}

// The word on the first row, selected by a double click, and nothing else.
async function selectPrinted(page: Page, id: string): Promise<void> {
  const at = await printedWord(page, id);
  await page.mouse.dblclick(at.x, at.y);
}

// The terminal's own menu, opened by a right click on the first row's word (inside a selection, which keeps it), every
// item of it inside the panel.
async function terminalMenu(page: Page, id: string): Promise<Locator> {
  const at = await printedWord(page, id);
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

test('Attach selection to chat: the menu attaches the selection and Edit ▸ Attach the screen when none, each as one block in the session’s composer, which has the keyboard; nothing is sent until Enter; at 125 % the grid refits and a selection is under the pointer', async () => {
  test.setTimeout(150_000);
  await scene({ titles: ['Attach alpha'], label: 'u6b5-attach' }, async (s) => {
    const { page } = s;
    const id = s.ids[0]!;
    await launchReady(page, id, turnsJournal(s.scratch.root, 'u6b5-attach', 1), { cwd: s.repo });
    await show(s, id);
    const box = s.pane.locator(`[data-composer="${await addressed(page, id)}"]`).getByRole('textbox', { name: 'Message' });
    const chips = box.locator('[data-pasted="text"]');
    const terminal = await shownTerminal(page);
    const attachSelected = async () => {
      await selectPrinted(page, terminal);
      await (await terminalMenu(page, terminal)).getByRole('menuitem', { name: 'Attach selection to chat' }).click();
    };

    // B2: a selection, attached from the menu, is one block in this session's composer, which takes the keyboard; the
    // block is the selection alone, not the screen it was chosen from
    await runIn(page, terminal, "clear; printf 'attach-%s\\n' first", 'attach-first');
    await attachSelected();
    await expect(chips).toHaveCount(1);
    expect(await pastedText(page, chips.first())).toBe('attach-first');
    await expect(box, 'the composer has the keyboard').toBeFocused();

    // B3: with nothing selected (the click that types the command clears the selection), Edit ▸ Attach selection to chat
    // attaches what the screen shows, a second block
    await runIn(page, terminal, "clear; printf 'attach-%s\\n' second third", 'attach-third');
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

    // Zoom. The sidebar is folded in both readings: at 125 % this window has less room than the sidebar is kept in, and
    // the width it gives back would hide that the column has fewer characters.
    await page.getByRole('banner').getByRole('button', { name: 'Toggle sidebar', exact: true }).click();
    await expect(page.locator('[data-region="sidebar"]')).toHaveAttribute('inert', '');
    let read = 0;
    let before = (await gridOf(page, terminal, `actual${++read}`))!;
    await expect(async () => {
      const last = before;
      before = (await gridOf(page, terminal, `actual${++read}`))!;
      expect(before, 'the grid has settled').toEqual(last);
    }).toPass({ timeout: 30_000 });
    await zoomTo(s.maws.app, page, 1.25);
    let reads = 0;
    await expect(async () => {
      const after = (await gridOf(page, terminal, `zoomed${++reads}`))!;
      expect(after.pty.cols, `at 125 % the pty has the grid's columns: ${JSON.stringify(after)}`).toBe(after.emulator);
      expect(after.pty.cols, 'fewer columns than at 100 %').toBeLessThan(before.pty.cols);
      expect(after.pty.rows, 'fewer rows than at 100 %').toBeLessThan(before.pty.rows);
    }).toPass({ timeout: 30_000 });
    await runIn(page, terminal, "clear; printf 'zoomed-%s\\n' 125", 'zoomed-125');
    await attachSelected();
    await expect(chips).toHaveCount(1);
    expect(await pastedText(page, chips.first()), 'the word under the pointer is the selection').toBe('zoomed-125');
    await zoomTo(s.maws.app, page, 1);
  });
});

// W14: real-pane takeover through the product confirm.
import "./terminal-take-over";

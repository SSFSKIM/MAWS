// Settings and the app's pages end to end. UX wave U7b (O-40): Settings is a dialog over the window, no longer a tab, so
// every case reads it through `settingsDialog`. A profile from before the settings split launches: its version-2
// `settings.json` migrated and divided by owner, the dialog opened from the application menu, a chord recorded, refused,
// unbound and reset with the menu following, and the choices of the three files read back after a relaunch, the look applied to
// the window. Then what only a real layout shows: the dialog's lines and rows at the window's two ends of width, and the
// Customize and Projects pages over a real disk inventory, wide and narrow.
import { openAppDestination, openSettings, pageRegion, settingsDialog } from './support/shell';
import { chooseCustomize, customizePage } from './support/customize';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { scratchMarketplace, writePluginCliStub } from '../test/support/plugin-cli-stub';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { launchMaws, REPO_ROOT } from './support/launch';

const accelerator = (app: ElectronApplication, id: string) => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.accelerator ?? null, id);
const keyRow = (page: Page, title: string) => settingsDialog(page).getByRole('table', { name: 'Key bindings' }).getByRole('row', { name: title, exact: true });
const toolSwitch = (page: Page, name: string) => settingsDialog(page).getByRole('group', { name: 'MAWS tools', exact: true }).getByRole('switch', { name, exact: true });
// The window's content at a size, once the page has it
async function resize(app: ElectronApplication, page: Page, width: number, height: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows().find((win) => !win.isDestroyed())!.setContentSize(width, height), [width, height] as const);
  await page.waitForFunction(([width, height]) => window.innerWidth === width && window.innerHeight === height, [width, height] as const);
}
// P5 O3-A (docs/doperpowers/plans/2026-10-28-p5-o3-spine.md §3): the client's file and the machine's, each its owner's fields
const readFile = (userData: string, name: 'settings.json' | 'machine-settings.json' | 'machine-session-defaults.json') => JSON.parse(readFileSync(join(userData, name), 'utf8')) as Record<string, unknown>;
const readSettings = (userData: string) => readFile(userData, 'settings.json');
const readMachineSettings = (userData: string) => readFile(userData, 'machine-settings.json');

test('settings: a v2 file migrates; ⌘, opens the dialog; a chord is recorded, refused, unbound and reset; the route, the policy, the default tools, the font and the width persist and apply', async () => {
  test.setTimeout(120_000);
  const userData = mkdtempSync(join(tmpdir(), 'maws-c11-settings-'));
  writeFileSync(join(userData, 'settings.json'), readFileSync(join(REPO_ROOT, 'test/fixtures/settings/v2.json')));
  const FONT = 'Courier New';
  // What the window draws in: the root's font stack and transcript column (App.tsx keeps both on the settings' values)
  const look = (page: Page) => page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    return { font: root.getPropertyValue('--font-mono').trim(), measure: root.getPropertyValue('--measure').trim() };
  });
  const TOKENS = { font: '"SF Mono", "JetBrains Mono", Menlo, monospace', measure: '768px' };
  const CHOSEN = { font: `"${FONT}", ${TOKENS.font}`, measure: '1280px' };
  try {
    let maws = await launchMaws({ userData });
    try {
      const { app, page } = maws;
      // Migrated on load and split by owner: the client's fields in settings.json, the machine's in machine-settings.json
      // (every field of each is src/shared/settings/defaults.test.ts's)
      expect(readSettings(userData)).toMatchObject({ version: 21, theme: 'system', keymap: { 'attention.next': 'Cmd+Alt+J' }, notifications: { enabled: false } });
      expect(readSettings(userData)).not.toHaveProperty('gateway');
      expect(readMachineSettings(userData)).toMatchObject({ version: 1, gateway: { defaultRoute: 'gateway', relayUnreachable: 'ask', offerDirect: true } });
      expect(readMachineSettings(userData)).not.toHaveProperty('keymap');

      expect(await accelerator(app, 'settings.open')).toBe('Cmd+,');
      const view = await openSettings(app, page);

      // Record ⌘⇧U for Next Needs-you: the row and the Go menu's item follow.
      const next = keyRow(page, 'Next Needs-you');
      await expect(next.locator('kbd')).toHaveText('⌘⌥J');
      await next.getByRole('button', { name: 'Change Next Needs-you' }).click();
      await page.keyboard.press('Meta+Shift+KeyU');
      await expect(next.locator('kbd')).toHaveText('⌘⇧U');
      await expect.poll(() => accelerator(app, 'attention.next')).toBe('Cmd+Shift+U');

      // ⌘K belongs to the command palette: refused, still recording; Backspace unbinds.
      await next.getByRole('button', { name: 'Change Next Needs-you' }).click();
      await page.keyboard.press('Meta+KeyK');
      await expect(next.getByRole('alert')).toBeVisible();
      await page.keyboard.press('Backspace');
      await expect.poll(() => accelerator(app, 'attention.next')).toBe(null);
      expect(readSettings(userData).keymap).toEqual({ 'attention.next': null });

      // Reset to defaults, after its confirm
      await view.getByRole('button', { name: 'Reset to defaults' }).click();
      await page.getByRole('dialog', { name: 'Reset every key binding?' }).getByRole('button', { name: 'Reset', exact: true }).click();
      await expect(next.locator('kbd')).toHaveText('⌘⇧J');
      await expect.poll(() => accelerator(app, 'attention.next')).toBe('Cmd+Shift+J');

      // The default route and the relay-unreachable policy, one field each of the machine's file
      const gateway = view.getByRole('region', { name: 'Gateway' });
      await gateway.getByRole('radio', { name: 'Direct' }).check();
      await gateway.getByRole('combobox', { name: 'If the relay is down' }).selectOption('wait');
      await expect.poll(() => readMachineSettings(userData).gateway).toEqual({ defaultRoute: 'direct', relayUnreachable: 'wait', offerDirect: true });

      // The permission mode a session gets when the engine refuses auto, the machine's too; no other test drives its row
      const fallback = view.getByRole('combobox', { name: 'When auto mode is unavailable' });
      await expect(fallback).toHaveValue('acceptEdits');
      await fallback.selectOption({ label: 'Plan' });
      await expect.poll(() => readMachineSettings(userData).permissions).toEqual({ autoFallback: 'plan' });

      // Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, §H): the machine's default tools. Artifacts off
      // takes Documents and Dashboards with it, greyed, and the whole set goes to a file of its own.
      await toolSwitch(page, 'Artifacts').click();
      for (const name of ['Documents', 'Dashboards']) {
        await expect(toolSwitch(page, name), name).toHaveAttribute('aria-checked', 'false');
        await expect(toolSwitch(page, name), `${name}: greyed`).toBeDisabled();
      }
      await expect.poll(() => (existsSync(join(userData, 'machine-session-defaults.json')) ? readFile(userData, 'machine-session-defaults.json') : null))
        .toEqual({ version: 1, mawsTools: { artifacts: false, documents: false, dashboards: false, auxiliary: true, question: 'maws' } });

      // The monospace font and the transcript width, applied to the window at once
      expect(await look(page)).toEqual(TOKENS);
      const font = view.getByRole('group', { name: 'Monospace font' }).getByRole('textbox', { name: 'Monospace font' });
      await font.fill(FONT);
      await font.press('Enter');
      await view.getByRole('group', { name: 'Transcript width' }).getByText('Wide', { exact: true }).click();
      await expect.poll(() => look(page)).toEqual(CHOSEN);
      await expect.poll(() => readSettings(userData).appearance).toEqual({ monoFont: FONT, transcriptWidth: 1280 });
      expect(readSettings(userData).keymap).toEqual({});
      expect(maws.consoleErrors()).toEqual([]);
    } finally {
      await maws.cleanup();
    }

    // Relaunched over the same profile, every choice is where it was left, and the look is on the window again.
    maws = await launchMaws({ userData });
    try {
      const { app, page } = maws;
      await expect.poll(() => look(page)).toEqual(CHOSEN);
      const view = await openSettings(app, page);
      const gateway = view.getByRole('region', { name: 'Gateway' });
      await expect(gateway.getByRole('radio', { name: 'Direct' })).toBeChecked();
      await expect(gateway.getByRole('combobox', { name: 'If the relay is down' })).toHaveValue('wait');
      for (const [name, on] of [['Artifacts', false], ['Documents', false], ['Auxiliary', true]] as const) await expect(toolSwitch(page, name), name).toHaveAttribute('aria-checked', String(on));
      await expect(view.getByRole('region', { name: 'Notifications' }).getByRole('switch', { name: 'Notify when I am not looking at that session' })).toHaveAttribute('aria-checked', 'false');
      expect(maws.consoleErrors()).toEqual([]);
    } finally {
      await maws.cleanup();
    }
  } finally {
    rmSync(userData, { recursive: true, force: true });
  }
});

// How far the body scrolls sideways, and each element that reaches past its content box unclipped (by tag, test id and
// class, with its width and how far it reaches, in px): what a failure names. No text and no other attribute is read, as a row may
// draw the machine's own values.
function sidewaysOverflow(body: Element): { overflow: number; content: number; past: string[] } {
  const style = getComputedStyle(body);
  const box = body.getBoundingClientRect();
  const left = box.left + body.clientLeft + parseFloat(style.paddingLeft);
  const right = box.left + body.clientLeft + body.clientWidth - parseFloat(style.paddingRight);
  const past: string[] = [];
  for (const el of Array.from(body.querySelectorAll('*'))) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.right <= right + 0.5) continue;
    let clipped = false; // inside a box that clips it (a truncated path), it scrolls nothing
    for (let up = el.parentElement; up !== null && up !== body && !clipped; up = up.parentElement) clipped = getComputedStyle(up).overflowX !== 'visible';
    if (clipped) continue;
    const testId = el.getAttribute('data-testid');
    past.push(`${el.tagName.toLowerCase()}${testId === null ? '' : ` [data-testid=${testId}]`} .${(el.getAttribute('class') ?? '').trim().split(/\s+/).join('.')} width ${r.width.toFixed(1)}, ${(r.right - right).toFixed(1)} past`);
  }
  return { overflow: body.scrollWidth - body.clientWidth, content: Math.round(right - left), past: past.slice(0, 12) };
}

type Stacking = { row: string; controlUnderLabel: boolean; noteUnderControl: boolean };
// Each drawn row of the table: whether its control starts under its label and its note under its control. A note that
// waits (the word cut) is not drawn and takes no box: what stands under the control is its line, when it has one. A
// bare row (Stop all, the word cut's G136) draws its control alone, its label read by the accessibility tree only (a
// 1 px visually hidden box): there is no label to stack under, so only its line is held under its control.
const stackingOf = (column: Locator): Promise<Stacking[]> =>
  column.locator('[data-settings-row][role="group"]').evaluateAll((rows) =>
    rows
      .filter((row) => row.getBoundingClientRect().height > 0)
      .map((row) => {
        const name = document.getElementById(row.getAttribute('aria-labelledby')!)!;
        const named = name.getBoundingClientRect();
        const bare = named.width <= 1 && named.height <= 1;
        const boxes = Array.from(row.children)
          .filter((child) => !(bare && child === name))
          .map((child) => child.getBoundingClientRect())
          .filter((box) => box.height > 0);
        const [label, control, note] = bare ? [undefined, ...boxes] : boxes;
        return { row: row.getAttribute('data-settings-row')!, controlUnderLabel: bare || control!.top >= label!.bottom - 1, noteUnderControl: note === undefined || note.top >= control!.bottom - 1 };
      }),
  );

// U11a M9 (l8-settings-06, A5 and A6; the word cut, docs/doperpowers/specs/2026-11-16-word-cut-design.md, G13 to G15):
// the page at the two widths its dialog has, measured, which no unit test can. At the default window the body has its
// full 760 px, and every line that stands at rest is one line; a row's note opens floating, moving no row. At the
// window's smallest, 600 px, the view is about 550 px wide: the index is still a column, every row stacks, and nothing
// scrolls sideways.
test('settings: each line at rest is one line where the body has its 760 px, a note opens without moving its row; at the smallest window every row stacks and nothing scrolls sideways', async () => {
  // An engine config home about as long as a person's own (/Users/<name>/.claude): a line at rest names a folder in it
  const configHome = mkdtempSync('/tmp/maws-line-');
  const maws = await launchMaws({ env: { CLAUDE_CONFIG_DIR: configHome } });
  try {
    const { app, page } = maws;
    await resize(app, page, 1440, 900); // the default window
    const view = await openSettings(app, page);
    const nav = view.getByRole('navigation', { name: 'Settings sections' });
    const column = view.locator('[data-settings-column]');

    // 1. the default window: every line at rest one line
    expect((await column.boundingBox())!.width, 'the body has its full 760 px').toBe(760);
    await expect(column.locator('[data-settings-row="sessions.terminalActs"]'), 'drawn once the spine has answered').toBeVisible();
    const lines = await column.locator('[data-settings-row] [data-settings-note="line"]').evaluateAll((nodes) =>
      nodes.map((node) => ({
        row: node.closest('[data-settings-row]')!.getAttribute('data-settings-row')!,
        text: node.textContent ?? '',
        height: node.getBoundingClientRect().height,
        // A line with Copy can be taller than the type, but never a second line.
        singleLine: Math.max(parseFloat(getComputedStyle(node).lineHeight), node.querySelector('button')?.getBoundingClientRect().height ?? 0),
      })),
    );
    expect(lines.length, 'lines stand at rest').toBeGreaterThan(0);
    for (const line of lines) expect(line.height, `${line.row}: ${line.text}`).toBeLessThanOrEqual(line.singleLine + 0.5);
    // pointing at a row opens its note under the row, floating over what follows: the row keeps its height (no row
    // moves); leaving it closes the note. The row stands mid-body, so the note has the room to open down.
    const binary = column.getByRole('group', { name: 'Binary', exact: true });
    const note = binary.locator('[data-row-note]');
    await expect(note).toBeHidden();
    await binary.evaluate((row) => row.scrollIntoView({ block: 'center' }));
    const resting = (await binary.boundingBox())!;
    await binary.hover();
    await expect(note).toBeVisible();
    expect((await note.boundingBox())!.y, 'the note under the row’s control').toBeGreaterThanOrEqual((await binary.getByRole('button', { name: 'Change…' }).boundingBox())!.y);
    const pointed = (await binary.boundingBox())!;
    expect([pointed.y, pointed.height], 'the row neither moves nor grows: the note floats').toEqual([resting.y, resting.height]);
    await nav.hover();
    await expect(note).toBeHidden();
    // a short window: the index's list scrolls by itself inside the shorter dialog, its last entry within reach
    await resize(app, page, 1440, 600);
    const list = nav.locator('[data-settings-index]');
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight), 'the list scrolls by itself').toBe(true);
    await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await expect(nav.getByRole('button').last()).toBeInViewport();

    // 2. the window at its smallest: the index is still a column; every row is stacked; nothing scrolls sideways
    await resize(app, page, 600, 900);
    await expect.poll(async () => Math.round((await view.boundingBox())!.width), { message: 'the dialog at 100vw - 48px' }).toBe(552);
    expect((await nav.boundingBox())!.x + (await nav.boundingBox())!.width, 'the index is a column at the left').toBeLessThanOrEqual((await column.boundingBox())!.x);
    for (const row of await stackingOf(column)) {
      expect(row.controlUnderLabel, `${row.row}: its control under its label`).toBe(true);
      expect(row.noteUnderControl, `${row.row}: its note under its control`).toBe(true);
    }
    const binding = keyRow(page, 'Next Needs-you');
    expect((await binding.getByRole('cell').first().boundingBox())!.y, 'a key binding stacks its title over its chord').toBeLessThanOrEqual((await binding.locator('kbd').boundingBox())!.y);
    const sideways = await view.locator('[data-settings-body]').evaluate(sidewaysOverflow);
    expect(sideways.overflow, `nothing scrolls sideways; past the body's ${sideways.content} px: ${sideways.past.join('; ') || 'nothing'}`).toBeLessThanOrEqual(0);
    expect(maws.consoleErrors()).toEqual([]);
  } finally {
    await maws.cleanup();
    rmSync(configHome, { recursive: true, force: true });
  }
});

// UX2-K: the app-level libraries with no session, over a real disk inventory and the plugin CLI boundary, at the default
// window and at a narrow one, where the pages reflow. UX wave U7b (O-40): each opens as a page beside the sidebar.
test('Customize and Projects are reachable without a chat, at desktop and narrow widths', async () => {
  const userData = realpathSync(mkdtempSync(join(tmpdir(), 'maws-ux2k-')));
  const directory = join(userData, 'harbor-quarterly-review');
  mkdirSync(join(directory, '.claude', 'skills', 'review-quarterly'), { recursive: true });
  writeFileSync(join(directory, '.claude', 'skills', 'review-quarterly', 'SKILL.md'), '---\nname: review-quarterly\ndescription: Review the quarterly narrative against the financial source documents.\n---\n# Quarterly review\n');
  writeFileSync(join(directory, '.mcp.json'), JSON.stringify({ mcpServers: { documents: { type: 'http', url: 'https://example.invalid/mcp?token=must-not-reach-renderer' } } }));
  const plugins = [{ name: 'editorial-tools', version: '1.0.0', description: 'Review and refine the quarterly narrative.' }];
  const market = scratchMarketplace(join(userData, 'marketplace'), { name: 'harbor-tools', plugins });
  const cli = writePluginCliStub(userData, { marketplaces: [{ name: 'harbor-tools', source: 'directory', path: market, plugins }], installed: [{ id: 'editorial-tools@harbor-tools', version: '1.0.0', scope: 'user', enabled: true, projectPath: null }], fail: {} });
  try {
    const maws = await launchMaws({ userData, env: { MAWS_HARNESS: '0', MAWS_E2E_ENGINE_BIN: cli.bin }, prepare: ({ claudeConfigDir }) => {
      // The cold inventory reads this registry, not the CLI stub's declared installations.
      mkdirSync(join(claudeConfigDir, 'plugins'), { recursive: true });
      writeFileSync(join(claudeConfigDir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
        'editorial-tools@harbor-tools': [{ scope: 'user', installPath: join(market, 'plugins', 'editorial-tools'), version: '1.0.0' }],
      } }));
      mkdirSync(join(claudeConfigDir, 'skills', 'proofread'), { recursive: true });
      writeFileSync(join(claudeConfigDir, 'skills', 'proofread', 'SKILL.md'), '---\nname: proofread\ndescription: Check wording, consistency and citations.\n---\n# Proofread\n');
      writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ mcpServers: { notion: { type: 'http', url: 'https://example.invalid/notion' } } }));
    } });
    try {
      const { page, app } = maws;
      const added = await page.evaluate(async (directory) => window.maws.invoke('session.projects.add', { directory }), directory);
      expect(added.ok).toBe(true);
      const fits = async () => {
        const destination = pageRegion(page);
        await expect.poll(async () => { const box = (await destination.boundingBox())!; return Math.round(box.x + box.width); }).toBe(await page.evaluate(() => innerWidth));
        expect(await destination.evaluate((el) => el.scrollWidth - el.clientWidth), 'the page does not scroll sideways').toBe(0);
      };
      for (const [width, height] of [[1280, 820], [620, 820]] as const) {
        await openAppDestination(page, 'Customize'); // at the width before: the narrow one is reached with the page open
        await page.getByRole('combobox', { name: 'Project', exact: true }).selectOption({ label: 'harbor-quarterly-review' });
        await resize(app, page, width, height);
        await chooseCustomize(page, { view: 'My items', show: 'Plugins' });
        await expect(page.locator('[data-plugins-section="my-items"]')).toBeVisible();
        await fits();
        await chooseCustomize(page, { show: 'Skills' });
        await expect(customizePage(page).getByRole('button', { name: 'View review-quarterly' })).toBeVisible();
        await fits();
        await chooseCustomize(page, { show: 'Connectors' });
        await expect(page.getByText('documents', { exact: true })).toBeVisible();
        await expect(page.locator('body')).not.toContainText('must-not-reach-renderer');
        await fits();
        await openAppDestination(page, 'Projects');
        await fits();
      }
      expect(await page.evaluate(async () => { const snapshot = await window.maws.invoke('session.list', {}); return snapshot.ok ? snapshot.value.sessions.length : -1; })).toBe(0);
    } finally { await maws.cleanup(); }
  } finally { rmSync(userData, { recursive: true, force: true }); }
});

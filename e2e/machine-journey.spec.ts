// RW11 H4, parent acceptance 1, 3, 4 and 6. For both adds the app itself issues the code and signs the new state.
// The only answers given on its behalf are the stand-in for Access, Time Machine exclusion and Touch ID. No provider
// account: a shell script stands in for the Claude installer/login, and the workstation replay answers in a real session.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node-pty';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { appReplay } from '../test/support/rw/app';
import { ADD } from '../src/renderer/src/machines-add/copy';
import { ORG, SECTIONS } from '../src/renderer/src/settings-tab/copy';
import { launchMaws, type MawsLaunch } from './support/launch';
import { acts, entry, exchange, head, openPage, part, picture, question, row, shown, Stage } from './support/machine-restart';
import { startLocalOrg } from './support/local-org';
import { appEnv, appRoot, buildOf, GitHub, HOST, link, Machine, RUN, running, told, Way } from './support/machine-update';
import { deviceOf } from './support/remote-scene';
import { cleanupAll } from './support/remote-latency-page';
import { placeItem, projectChip } from './support/remote-page';
import { menu } from './support/menu';
import { showView } from './support/sidebar';
import { settingsDialog } from './support/shell';
import { endProfileProcesses, isAlive } from './support/processes';

test.skip(process.env.MAWS_MACHINE_JOURNEY !== '1', 'e2e/support/machine-update.sh in the Linux namespaces');
test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: 30_000 });

const NAME = 'studio';
const button = (within: Locator, name: string) => within.getByRole('button', { name, exact: true });
const ticks = { timeout: 60_000, intervals: [40] };

// Count the actions as they happen; filling a field isn't a press, submitting it is.
class Clock {
  readonly start = performance.now();
  presses = 0;
  readonly prompts: string[] = [];
  constructor(readonly route: string) {}
  async press(control: Locator) {
    const at = performance.now();
    await control.click();
    this.presses++;
    const wait = Math.round(performance.now() - at);
    if (wait > 1_000) console.log(`[journey] ${this.route} press ${this.presses}: waited ${wait} ms`);
  }
  async enter(page: Page) { await page.keyboard.press('Enter'); this.presses++; }
  mark(what: string) {
    console.log(`[journey] ${this.route} +${Math.round(performance.now() - this.start)} ms ${what} (${this.presses} presses, ${this.prompts.length} prompts: ${this.prompts.join(', ')})`);
  }
}

function software(m: Machine) {
  const dir = join(m.home, '.stand-in');
  mkdirSync(dir);
  appendFileSync(join(m.home, '.bashrc'), 'export PATH="$HOME/.stand-in:$HOME/.local/bin:$PATH"\n');
  const config = join(m.home, '.claude');
  mkdirSync(config);
  writeFileSync(join(dir, 'rw-profile'), config);
  writeFileSync(join(dir, 'rw-starting'), 'first-chat');
  writeFileSync(join(dir, 'cli'), `#!/bin/sh
case "$1 $2" in
  '--version ') echo '2.1.358 (Claude Code)';;
  'auth status') if [ -f "$HOME/.signed-in" ]; then echo '{"loggedIn":true}'; else echo '{"loggedIn":false}'; exit 1; fi;;
  'auth login')
    echo $$ > "$HOME/.signing-in"
    echo 'Paste code here if prompted > '
    read -r code && [ "$code" = right ] || exit 1
    touch "$HOME/.signed-in"
    echo 'Login successful.';;
  *) exec '${appReplay(dir)}' "$@";;
esac
`, { mode: 0o755 });
  // Only the product's Claude installer line is intercepted. The Linux MAWS installer uses the system curl.
  writeFileSync(join(dir, 'curl'), `#!/bin/sh
[ "$2" = https://claude.ai/install.sh ] || exec /usr/bin/curl "$@"
echo 'mkdir -p "$HOME/.local/bin"; cp "$HOME/.stand-in/cli" "$HOME/.local/bin/claude"'
`, { mode: 0o755 });
  return join(m.home, '.local', 'bin', 'claude');
}

async function fromHere(page: Page, clock: Clock, cut?: { way: Way; m: Machine }) {
  await clock.press(page.locator(`[data-ssh-host="${HOST}"]`).getByRole('option').first());
  const run = page.locator('[data-ssh-add-sheet]');
  await expect(run).toHaveAttribute('data-ssh-add-step', 'ready', { timeout: 30_000 });
  clock.mark('checked');
  clock.prompts.push('name');
  await run.getByRole('textbox', { name: ORG.machineName }).fill(NAME);
  if (cut) {
    cut.way.hold(8_000_000);
    await clock.press(button(run, ADD.install));
    await expect(run).toContainText(/Copying to studio.local… [1-9]/, { timeout: 60_000 });
    cut.way.drop();
    await expect(run).toContainText(/connection .* closed|Copying mawsd .* didn’t finish/, { timeout: 30_000 });
    expect(cut.m.runs()).toBeNull();
    await picture(page, 'journey-install-interrupted');
    await clock.press(button(run, ADD.tryAgain));
    await expect(run).toHaveAttribute('data-ssh-add-step', 'ready', ticks);
    await run.getByRole('textbox', { name: ORG.machineName }).fill(NAME);
  }
  await clock.press(button(run, ADD.install));
  await expect(page.locator('[data-machine-ready]')).toBeVisible({ timeout: 90_000 });
}

async function fromThere(a: MawsLaunch, m: Machine, clock: Clock) {
  const { page, app } = a;
  await clock.press(page.getByRole('option', { name: ADD.withCode, exact: true }));
  const sheet = page.getByRole('dialog', { name: ORG.enrollTitle, exact: true });
  clock.prompts.push('name');
  await sheet.getByLabel(ORG.machineName, { exact: true }).fill(NAME);
  await clock.press(button(sheet, ORG.makeCode));
  await clock.press(button(sheet, ORG.copyLinux));
  await expect(button(sheet, ORG.copiedLinux)).toBeVisible();
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  const { sha, committedAt } = buildOf('newer');
  expect(copied).toBe(`curl -fsSL https://raw.githubusercontent.com/SSFSKIM/MAWS/${sha}/scripts/install-mawsd.sh | sh -s -- ${sha} ${committedAt.slice(0, 10)}`);
  const line = clock.route === 'published line' ? 'curl -fsSL https://raw.githubusercontent.com/SSFSKIM/MAWS/master/scripts/install-mawsd.sh | sh' : copied;
  const tty = spawn('/bin/bash', ['-c', line], { env: m.shellEnv, cwd: m.home, cols: 180, rows: 40 });
  clock.presses++; // Return at the other machine
  let seen = '';
  tty.onData(data => void (seen += data));
  let over = false;
  const exited = new Promise<number>(done => tty.onExit(({ exitCode }) => { over = true; done(exitCode); }));
  try {
    await expect.poll(() => seen, ticks).toContain('Enrollment code: ');
    clock.mark('code prompt');
    await clock.press(button(sheet, ORG.copyCode));
    await expect(button(sheet, ORG.copied)).toBeVisible();
    const code = await app.evaluate(({ clipboard }) => clipboard.readText());
    expect(code.startsWith('smns-enroll-v2.')).toBe(true);
    clock.prompts.push('code');
    clock.mark('entered code');
    tty.write(code + '\r');
    clock.presses++;
    await expect.poll(() => seen.includes('Key id  '), ticks).toBe(true);
    clock.mark('posted key');
    expect(seen.includes(code), 'the code is hidden').toBe(false);
    for (const field of ['Name', 'Ref', 'Key id']) {
      const value = seen.match(new RegExp(field + ' +([^\\s]+)'))?.[1];
      expect(value).toBeTruthy();
      await expect(sheet.getByText(value!, { exact: true })).toBeVisible({ timeout: 30_000 });
    }
    clock.mark('comparison appears');
    clock.prompts.push('approval');
    await clock.press(button(sheet, ORG.approve));
    await expect(exited).resolves.toBe(0);
  } finally {
    if (!over) tty.kill();
    await app.evaluate(({ clipboard }) => clipboard.clear());
  }
}

async function firstChat(page: Page, m: Machine, bin: string, clock: Clock) {
  const ready = page.locator('[data-machine-ready]');
  const terminal = ready.locator('[data-setup-terminal]');
  const install = button(ready, 'Install…');
  await expect(install).toBeVisible({ timeout: 90_000 });
  clock.mark('answers, Claude Code missing');
  await clock.press(install);
  await expect(terminal).toHaveAttribute('data-setup-terminal', 'typed', ticks);
  expect(existsSync(bin)).toBe(false);
  await clock.enter(page);
  const signIn = button(ready, 'Sign in…');
  await expect(signIn).toBeEnabled({ timeout: 30_000 });
  expect(existsSync(bin)).toBe(true);
  clock.mark('installed');
  await clock.press(signIn);
  await expect(terminal).toHaveAttribute('data-setup-terminal', 'typed', ticks);
  await clock.enter(page);
  await expect.poll(() => page.evaluate(() => {
    const id = document.querySelector('[data-setup-terminal] [data-terminal-id]')?.getAttribute('data-terminal-id');
    const all = (window as unknown as { __maws_terminals?: { lines(id: string): string[] | null } }).__maws_terminals;
    return id == null ? '' : (all?.lines(id) ?? []).join('');
  }), ticks).toContain('Paste code here');
  clock.prompts.push('Claude code');
  await page.keyboard.type('right');
  await clock.enter(page);
  await expect(ready).toHaveAttribute('data-machine-ready', 'yes', ticks);
  await expect(button(ready, 'Set up…')).toBeEnabled();
  expect(existsSync(join(m.home, '.signed-in'))).toBe(true);
  clock.mark('ready');
  await clock.press(button(ready, 'New chat there'));
  await expect(page.getByRole('button', { name: `Machine ${NAME}`, exact: true })).toBeVisible();
  await clock.press(projectChip(page, null));
  await clock.press(placeItem(page, 'No project'));
  const message = page.locator('[data-region="main"]').getByRole('textbox', { name: 'Message' });
  await clock.press(message);
  await page.keyboard.type('rw hello');
  await clock.enter(page);
  clock.mark('sent');
  clock.prompts.push('home trust');
  await clock.press(page.getByRole('button', { name: 'Review trust…' }));
  const trust = page.getByRole('dialog', { name: `Trust this folder on ${NAME}?` });
  await expect(trust).toContainText(m.home);
  await clock.press(button(trust, 'Trust and start'));
  clock.mark('trusted');
  await expect(page.locator('[data-transcript-scroller]').getByText('RW ready').first()).toBeVisible({ timeout: 60_000 });
  clock.mark('first answer');
  const projects = join(m.home, '.claude', 'projects');
  const transcripts = readdirSync(projects, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.jsonl'));
  const lines = transcripts.flatMap(file => readFileSync(join(projects, file), 'utf8').trim().split('\n'));
  expect(lines.filter(line => line.includes('rw hello'))).toHaveLength(1);
  expect(lines.filter(line => line.includes('RW ready'))).toHaveLength(1);
}

async function concurrentSetup(a: MawsLaunch, m: Machine) {
  const ready = a.page.locator('[data-machine-ready]');
  await button(ready, 'Install…').click();
  await expect(ready.locator('[data-setup-terminal]')).toHaveAttribute('data-setup-terminal', 'typed', ticks);
  const [other] = await Promise.all([
    a.app.waitForEvent('window'),
    a.app.evaluate(() => (globalThis as unknown as { __maws_documents: { openWindow(): number } }).__maws_documents.openWindow()),
  ]);
  await showView(other, 'Projects');
  await openPage(other);
  await shown(other).getByRole('button', { name: 'Install Claude Code…' }).first().click();
  await expect(other.getByText('Another MAWS window is setting studio up.', { exact: false })).toBeVisible();
  await expect(other.locator('[data-setup-terminal]')).toHaveCount(0);
  await picture(other, 'journey-setting-up-elsewhere');
  await other.close();
  await a.page.bringToFront();

  const terminal = ready.locator('[data-setup-terminal]');
  await terminal.locator('textarea').focus();
  await a.page.keyboard.press('Enter');
  await button(ready, 'Sign in…').click();
  await expect(terminal).toHaveAttribute('data-setup-terminal', 'typed', ticks);
  await a.page.keyboard.press('Enter');
  const pidFile = join(m.home, '.signing-in');
  await expect.poll(() => existsSync(pidFile), ticks).toBe(true);
  const pid = Number(readFileSync(pidFile, 'utf8'));
  await expect(button(ready, 'Stop')).toBeVisible({ timeout: 10_000 });
  // The machine still answers: let just one end be refused, before the PTY host sees it.
  await a.app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, unknown> })._invokeHandlers;
    const key = 'maws:cmd:pty.kill';
    const real = handlers.get(key);
    if (!real) throw new Error('no pty.kill');
    handlers.set(key, () => {
      handlers.set(key, real);
      return { ok: false, error: { code: 'internal', message: 'refused', issues: { refusal: 'not-sent' } } };
    });
  });
  await button(ready, 'Stop').click();
  await expect(ready).toContainText('didn’t end this terminal');
  expect(isAlive(pid)).toBe(true);
  await picture(a.page, 'journey-terminal-still-open');
  await button(ready, 'Stop').click();
  await expect.poll(() => isAlive(pid), ticks).toBe(false);
  await expect(ready.locator('[data-setup-terminal]')).toHaveCount(0, { timeout: 30_000 });
}

for (const route of ['SSH', 'code', 'interrupted SSH', 'published line']) {
  const toChat = route === 'SSH' || route === 'code';
  test(`a clean machine added by ${route}${toChat ? ' to its first answer' : ''}`, async () => {
    test.setTimeout(300_000);
    const m = new Machine();
    const root = mkdtempSync(join(RUN, 'add-'));
    const profile = join(root, 'app');
    const undo: (() => unknown)[] = [() => rmSync(root, { recursive: true, force: true })];
    let a: MawsLaunch | undefined;
    try {
      mkdirSync(profile);
      const org = await startLocalOrg(root);
      undo.push(() => org.stop());
      const way = new Way();
      undo.push(() => way.close());
      const github = await GitHub.open();
      undo.push(() => github.close());
      await org.signIn(profile, await deviceOf(root, profile));
      const bin = software(m);
      undo.push(() => m.stop());
      await m.start({ MAWS_E2E: '1', MAWS_E2E_ENGINE_BIN: bin, MAWS_SHEET_PAGE: '0', DISABLE_AUTOUPDATER: '1' });
      expect(m.runs()).toBeNull();
      way.settings();
      await way.leads('key');
      mkdirSync(join(root, '.ssh'));
      writeFileSync(join(root, '.ssh', 'config'), `Host ${HOST}\n`);
      a = await launchMaws({ root: appRoot(), userData: profile, privateEvidence: true, env: { ...appEnv(), HOME: root, MAWS_E2E_FOREGROUND: '1', MAWS_DEV_STANDIN_USER: org.admin.email } });
      undo.push(() => a?.cleanup());
      a.app.process().once('exit', () => void endProfileProcesses(profile));
      const { page } = a;
      // Count the asks at the native boundary without needing Touch ID or storing a prompt's content.
      await a.app.evaluate(({ dialog, systemPreferences }) => {
        const asks = { sheets: 0, touches: 0 };
        Object.assign(globalThis, { __journey: asks });
        dialog.showMessageBox = async () => { asks.sheets++; return { response: 0, checkboxChecked: false }; };
        systemPreferences.promptTouchID = async () => { asks.touches++; };
      });
      await menu(a.app, 'settings.open');
      const settings = settingsDialog(page);
      await settings.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: SECTIONS.org, exact: true }).click();
      const add = button(settings, ORG.enrollAction);
      await expect(add).toBeEnabled({ timeout: 30_000 });
      const clock = new Clock(route);
      await clock.press(add);
      if (route === 'code' || route === 'published line') await fromThere(a, m, clock);
      else await fromHere(page, clock, route === 'SSH' ? undefined : { m, way });
      clock.mark('approved');
      if (toChat) await firstChat(page, m, bin, clock);
      else await expect(button(page.locator('[data-machine-ready]'), 'Install…')).toBeVisible({ timeout: 60_000 });
      if (route === 'published line') await concurrentSetup(a, m);
      const prompts = await a.app.evaluate(() => (globalThis as unknown as { __journey: { sheets: number; touches: number } }).__journey);
      expect(prompts).toEqual({ sheets: 1, touches: 1 });
      if (toChat) console.log(`[journey] ${route} including native sheet and Touch ID: ${clock.presses + prompts.sheets} presses, ${clock.prompts.length + prompts.sheets + prompts.touches} prompts`);
      expect(m.runs()).toBe(buildOf('newer').release);
      const state = (await org.chain()).chain.at(-1)!.state;
      const status = await m.types('"$HOME/.config/MAWS/mawsd/bin/mawsd" endpoint status --json');
      expect(state.machines).toHaveLength(1);
      expect(JSON.parse(status.said)).toMatchObject({ enrollment: 'org-listed', stateVersion: state.version, name: NAME, hub: { connected: true } });
      expect(JSON.parse(readFileSync(join(m.profile, 'machine.json'), 'utf8')).ref).toBe(state.machines[0]!.ref);
    } catch (error) {
      const body = await a?.page.locator('body').innerText({ timeout: 2_000 }).catch(() => '');
      console.log('[journey] last window', body?.replace(/smns-enroll-v2\.\S+/g, '[code]').slice(-1400), 'service:', m.runs());
      throw error;
    } finally {
      await cleanupAll(undo.reverse());
    }
  });
}
test('a returning profile, an older host, a cut update and another exchange in the same chat', async () => {
  test.setTimeout(420_000);
  const old = buildOf('older');
  const next = buildOf('newer');
  expect(old.sha).toBe('719452d339a74170194c09192e9a095efa5d5ab1');
  const m = new Machine();
  const way = new Way();
  const undo: (() => unknown)[] = [() => way.close()];
  let stage: Stage | undefined;
  try {
    way.settings();
    await way.leads('key');
    const github = await GitHub.open();
    undo.push(() => github.close());
    const s = await Stage.start({ direct: true, appRoot: appRoot(), installed: m.installed(old), a: { env: appEnv(), prepare: (dir, scene) => link(dir, scene) } });
    stage = s;
    undo.push(() => s.stop());
    const chat = await s.chat('Tide tables');
    await exchange(s, chat);
    await s.quit();
    await s.launch();
    const { page } = s;
    await openPage(page);
    expect(m.runs()).toBe(old.release);
    await expect.poll(async () => (await entry(page, s.scene))?.carrier, ticks).toBe('direct');
    expect((await entry(page, s.scene))!.capabilities).not.toContain('rl2.machine-says');
    await expect(head(page)).toHaveText(`${NAME} answers`);
    await expect(part(page, 'versions')).toContainText('The rest needs a newer MAWS there');
    await expect(part(page, 'folders')).toContainText('atlas', { timeout: 30_000 });
    await expect(acts(page).getByRole('button', { name: /^Restart chats/ })).toHaveCount(0);
    await exchange(s, chat);

    const update = async () => {
      await button(shown(page), 'Update MAWS…').click();
      await expect(question(page)).toContainText('What this stops isn’t known.');
      await button(question(page), 'Update MAWS').click();
    };
    way.hold(8_000_000);
    await update();
    await expect(running(page)).toContainText(/Copying MAWS \S+ to \S+, [1-9]\d* of \d+ MB/, { timeout: 60_000 });
    way.drop();
    await expect(told(page)).toContainText(/wasn’t updated|couldn’t|lost|stopped|isn’t known/i, { timeout: 60_000 });
    await picture(page, 'journey-cut-copy');
    expect(m.runs()).toBe(old.release);
    await s.sameProcesses([chat]);
    await exchange(s, chat);

    const olderHost = s.chatsPart()!;
    const follows = s.scene.sminos.follows();
    await update();
    await expect(told(page)).toContainText(`${NAME} runs MAWS ${next.version} now`, { timeout: 180_000 });
    expect(m.runs()).toBe(next.release);
    await follows();
    await expect(head(page)).toHaveText(`You can work on ${NAME}`, { timeout: 60_000 });
    await s.sameProcesses([chat]);
    await exchange(s, chat);
    const { build } = await s.b.request<{ build: { engineHostBuildId: string } }>('daemon.status');
    expect(build.engineHostBuildId).toBeTruthy();
    expect(build.engineHostBuildId).not.toBe(olderHost.buildId);
    await expect.poll(() => s.chatsPart()?.buildId, { timeout: 120_000 }).toBe(build.engineHostBuildId);

    await test.step('chats restart on the new service, without ending the old session', async () => {
      await s.closeLedger(chat);
      await acts(page).getByRole('button', { name: /^Restart chats/ }).click();
      await expect(question(page).getByRole('group', { name: 'Goes on' })).toContainText(chat.title);
      await expect(question(page).getByRole('group', { name: 'Stops' })).toContainText('No chat.');
      await button(question(page), 'Restart chats').click();
      await expect.poll(() => s.chatsParts.length, ticks).toBe(2);
      await expect(head(page)).toHaveText(`You can work on ${NAME}`, { timeout: 60_000 });
      await s.sameProcesses([chat]);
      await exchange(s, chat);
    });

    await test.step('a launch with no network gives the last answer, then the same chat comes back', async () => {
      s.cut();
      await expect(row(page)).toContainText('doesn’t answer', { timeout: 90_000 });
      await expect(part(page, 'works')).toContainText('Not known now.');
      await s.quit();
      await s.launch(false);
      await openPage(s.page);
      await expect(part(s.page, 'works')).toContainText('Not known now.', { timeout: 30_000 });
      await expect(part(s.page, 'versions')).toContainText(next.version);
      expect(m.runs()).toBe(next.release);
      await s.sameProcesses([chat]);
      s.restore();
      await s.linkIs('up');
      await expect(head(s.page)).toHaveText(`You can work on ${NAME}`, { timeout: 60_000 });
      await exchange(s, chat);
    });
  } catch (error) {
    if (stage) console.log('[journey] returning', m.runs(), await stage.page.locator('body').innerText({ timeout: 2000 }).catch(() => 'closed'));
    throw error;
  } finally {
    await cleanupAll(undo.reverse());
  }
});

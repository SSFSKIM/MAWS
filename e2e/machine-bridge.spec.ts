// RW11 H4: the setup sheet to the first controlled terminal session. machine-update.sh provides a Linux machine
// and the test org. MAWS_MACHINE_SMINOS is sminos/ from doperpowers, including its RW2 terminal fixture.
// Claude Code (including its marketplace and the engine side of the bridge) is synthetic. Setup, systemd, the
// sminos daemon, its connection to this machine's mawsd and the terminal's bridge child are the installed programs.
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { addressOf } from '../src/shared/machine/address';
import { openPage, part, picture, shown, Stage } from './support/machine-restart';
import { appRoot, buildOf, Machine, RUN } from './support/machine-update';
import { chatText, composerOf, shownTerminal, terminalRows, typeInTerminal } from './support/remote-page';
import { openSurface } from './support/shell';

test.skip(process.env.MAWS_MACHINE_JOURNEY !== '1', 'runs in the private Linux system of e2e/support/machine-update.sh');

const SESSION = 'ac2eb569-45f1-467a-af6b-b453a123ab28';
const ASK = 'Check the Atlas route.';
const REPLY = 'Atlas is ready for a route.';
const SEND = 'Try the coastal path.';

// Only the setup line in the terminal can put the plugin in place. The engine in the second terminal uses that
// copy to start its bridge, register the session with the SessionStart hook payload and accept one owner message.
const CLAUDE = `#!/usr/bin/python3 -I
import json, os, shutil, subprocess, sys
from pathlib import Path

home = Path.home()
config = home / ".claude"
plugins = config / "plugins"
plugin = plugins / "marketplaces/doperpowers/sminos"
args = sys.argv[1:]
if args == ["--version"]:
    print("2.1.358 (Claude Code)")
elif args == ["auth", "status"]:
    print('{"loggedIn":true}')
elif args == ["plugin", "marketplace", "add", "SSFSKIM/doperpowers"]:
    shutil.copytree(home / "marketplace", plugin)
elif args == ["plugin", "marketplace", "update", "doperpowers"]:
    assert plugin.is_dir()
elif args == ["plugin", "install", "sminos@doperpowers"]:
    record = {"installPath": str(plugin), "scope": "user"}
    (plugins / "installed_plugins.json").write_text(json.dumps({"version": 2, "plugins": {"sminos@doperpowers": [record]}}))
    (config / "settings.json").write_text('{"enabledPlugins":{"sminos@doperpowers":true}}')
elif args:
    sys.exit(1)
else:
    sys.path.insert(0, str(plugin / "tests/rw2"))
    import terminal

    class Atlas(terminal.Terminal):
        marker = "${SEND}"

    def observe(event, facts):
        if event == "answered":
            (home / "answer").write_text(session.context.answer["decision"]["behavior"])

    os.environ["SMINOS_HOME"] = str(config / "sminos")
    session = Atlas(os.environ, os.getcwd(), "${SESSION}", 0, "small", observe)
    session.count = 2
    try:
        # Human-readable content in place of RW2's numbered test data.
        terminal.record = lambda ordinal, index: ["${ASK}", "${REPLY}"][index]
        session.start()
        hook = dict(hook_event_name="SessionStart", source="startup", session_id=session.engine,
                    transcript_path=str(session.path), cwd=os.getcwd())
        subprocess.run([plugin / "bin/sminos", "record"], text=True, input=json.dumps(hook), check=True, timeout=15)
        terminal.record = lambda *_: "cat README.md"
        session.request()
        print("${REPLY}", flush=True)
        session.proc.wait()
    finally:
        session.close()
`;

test('set up sminos from studio’s page and send to its first terminal session', async () => {
  test.setTimeout(240_000);
  const source = process.env.MAWS_MACHINE_SMINOS;
  if (process.platform !== 'linux' || !RUN || !source) throw new Error('machine-update.sh and MAWS_MACHINE_SMINOS are required');
  const m = new Machine();
  let s: Stage | undefined;
  try {
    s = await Stage.start({ appRoot: appRoot(), installed: m.installed(buildOf('newer')) });
    s.scene.sminos.away(); // retire the scene's stand-in before the setup; it never lists a session
    const { page, b, folder } = s;
    // The Stage's .smns is local-only. Use a project this test org shares.
    writeFileSync(join(folder, '.smns'), JSON.stringify({ project: 'atlas', name: 'atlas', hub: { org: (await s.scene.org.chain()).org } }));
    symlinkSync(resolve(source), join(m.home, 'marketplace'));
    writeFileSync(join(m.home, '.local/bin/claude'), CLAUDE);
    const plugin = join(b.claudeConfigDir, 'plugins/marketplaces/doperpowers/sminos');
    const service = 'sminos-daemon.service';
    // No periodic discovery during this case: the very first session must be found through the watch.
    expect(m.ctl('set-environment', 'SMINOS_SWEEP_EVERY=600').code).toBe(0);
    const sheet = page.locator('[data-machine-ready]');
    const step = sheet.locator('[data-ready-step="sessions"]');
    const shell = sheet.locator('[data-setup-terminal]');
    await test.step('its line is typed, and waits for Return and then one confirmation', async () => {
      await openPage(page);
      await shown(page).getByRole('button', { name: 'Set up sminos…' }).first().click({ timeout: 75_000 });
      await expect(shell).toHaveAttribute('data-setup-terminal', 'typed', { timeout: 30_000 });
      const id = (await shell.locator('[data-terminal-id]').getAttribute('data-terminal-id'))!;
      const lines = async () => (await terminalRows(page, id)).join('');
      await expect.poll(lines).toMatch(/sminos\/bin\/sminos"? setup/);
      await picture(page, 'bridge-ready-to-install');
      expect(existsSync(plugin)).toBe(false);
      await page.keyboard.press('Enter');
      await expect.poll(lines, { timeout: 30_000 }).toContain('Apply these changes? [y/N]');
      await picture(page, 'bridge-confirm');
      expect(existsSync(join(m.home, '.config/systemd/user', service))).toBe(false);
      expect(existsSync(join(b.claudeConfigDir, 'sessions')), 'the engine has never run a session here').toBe(false);
      await page.keyboard.type('y');
      await page.keyboard.press('Enter');
    });

    await test.step('connected means its installed service has reached this enrollment', async () => {
      await expect(step).toHaveAttribute('data-state', 'done', { timeout: 60_000 });
      await expect(shell).toHaveCount(0, { timeout: 30_000 });
      const manifest = JSON.parse(readFileSync(join(plugin, '.claude-plugin/plugin.json'), 'utf8')) as { version: string };
      await expect(step).toContainText(`sminos ${manifest.version}, connected`);
      expect(m.ctl('is-active', service).out).toBe('active');
      expect(JSON.parse(readFileSync(join(b.sminosHome, 'daemon/identity.json'), 'utf8'))).toMatchObject({ ref: b.ref });
      expect(await b.request('daemon.status')).toMatchObject({ endpoint: { detail: { rl10: { connected: true } } } });
      await picture(page, 'bridge-connected');
      await sheet.getByRole('button', { name: 'Done' }).click();
    });

    await test.step('start in a terminal there, open from Running now, answer and send from here', async () => {
      await part(page, 'folders').getByRole('button', { name: 'Open atlas' }).click();
      await expect(page.getByText('README.md').first()).toBeVisible({ timeout: 30_000 });
      await openSurface(page, 'Terminal');
      const id = await shownTerminal(page);
      await expect.poll(() => terminalRows(page, id), { timeout: 30_000 }).toContainEqual(expect.stringContaining('dev@studio'));
      const started = performance.now();
      await typeInTerminal(page, id, '~/.local/bin/claude');
      await expect.poll(() => terminalRows(page, id), { timeout: 30_000 }).toContainEqual(expect.stringContaining(REPLY));
      await openPage(page);
      const row = part(page, 'running').locator(`[data-running="${addressOf(b.ref, SESSION)}"]`);
      await expect(row).toContainText('in a terminal', { timeout: 60_000 });
      await picture(page, 'bridge-running');
      await row.click();
      await expect(chatText(page, REPLY)).toBeVisible({ timeout: 30_000 });
      const once = page.locator('[data-request-card]').getByRole('button', { name: 'Allow once', exact: true });
      await expect(once).toBeVisible({ timeout: 30_000 });
      // On a clean home the first session creates sessions/ after sminos started. An answer must not
      // wait for the next 60 s sweep (the conversation and its request would already be on screen).
      const began = Date.now();
      await expect(once).toBeEnabled({ timeout: 15_000 }).catch(async (error: unknown) => {
        await once.hover();
        await page.getByRole('tooltip').first().waitFor({ timeout: 2_000 }).catch(() => undefined);
        console.log('Disabled reason', await once.evaluate((el) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent));
        await picture(page, 'bridge-disabled');
        throw error;
      });
      const elapsed = performance.now() - started;
      console.log(`[machine-bridge] first terminal command to Allow once enabled: ${Math.round(elapsed)} ms, request shown to enabled: ${Date.now() - began} ms`);
      expect(elapsed, 'first session discovered before the next periodic sweep').toBeLessThan(30_000);
      await picture(page, 'bridge-request');
      await once.click();
      const answer = join(m.home, 'answer');
      await expect.poll(() => existsSync(answer) && readFileSync(answer, 'utf8'), { timeout: 30_000 }).toBe('allow');
      await expect(once).toHaveCount(0, { timeout: 30_000 });
      await composerOf(page).click();
      await page.keyboard.type(SEND);
      await page.keyboard.press('Enter');
      const file = join(b.claudeConfigDir, 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'), SESSION + '.jsonl');
      const conversation = () => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { type: string; message: { content: unknown } });
      await expect.poll(() => conversation().filter((row) => row.type === 'user').map((row) => row.message.content), { timeout: 30_000 }).toEqual([ASK, SEND]);
      await expect(chatText(page, SEND)).toBeVisible({ timeout: 30_000 });
      await picture(page, 'bridge-controlled');
    });
  } catch (error) {
    if (s) {
      const { page, b } = s;
      console.log(await page.locator('body').innerText({ timeout: 2_000 }).catch(() => 'no page'));
      for (const id of await page.locator('[data-terminal-id]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-terminal-id')!))) console.log(await terminalRows(page, id));
      console.log(b.log().slice(-2000));
      for (const file of ['daemon.log', 'daemon.out', 'daemon.err']) {
        const path = join(b.sminosHome, file);
        if (existsSync(path)) console.log(readFileSync(path, 'utf8').slice(-2000));
      }
      await page.screenshot({ path: test.info().outputPath('failed.png') }).catch(() => undefined);
    }
    throw error;
  } finally {
    await s?.stop();
    await m.stop();
  }
});

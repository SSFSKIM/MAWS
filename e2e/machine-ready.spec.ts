// From a machine that answers to a first chat there (RW11 H2; docs/doperpowers/specs/2026-12-30-rw11-hosts-design.md,
// "Adding ends when it answers"), over a real `mawsd` with its real endpoint and terminals, once over the relay and once
// straight: a home with no Claude Code in it, its line typed and not sent, the install, the sign-in with its link and its
// code, a cut link and a restart of the app while it waits, sminos's line, and the first chat.
//
// MAWS_MACHINE_READY_LIVE=1 (pnpm e2e:machine-ready-live) runs the real installer and the real `claude auth login`, as far
// as a real code; without it both are stand-ins of this file's, so the gate needs no outside server.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { MachineState } from '../src/shared/ipc/schema/machines';
import { invoke, value } from './support/c7-replay';
import { launchMaws, type MawsLaunch } from './support/launch';
import { startRemoteScene, type RemoteScene } from './support/remote-scene';
import { SideJournal } from './support/side-replay';
import { showView, sidebarOf } from './support/sidebar';

test.skip(process.env.MAWS_MACHINE_READY_E2E !== '1', 'runs under pnpm e2e:machine-ready (MAWS_MACHINE_READY_E2E=1)');

test.use({ actionTimeout: 30_000 });

const LIVE = process.env.MAWS_MACHINE_READY_LIVE === '1';
const NAME = 'studio';
const ENGINE = 'b0c0d0e0-0000-4000-8000-0000000007a1';
const REPLY = 'The first chat there works.';
const LINK = 'https://claude.example.invalid/oauth/authorize?code=true';

// A `claude` that signs in as the real one asks: a link, then a code, asked again after a wrong one.
const CLAUDE = `#!/bin/sh
in="$HOME/.signed-in"
case "$1 $2" in
  '--version ') echo '2.1.358 (Claude Code)';;
  'auth status') if [ -f "$in" ]; then echo '{"loggedIn": true}'; else echo '{"loggedIn": false}'; exit 1; fi;;
  'auth login')
    echo 'Opening browser to sign in...'
    echo "If the browser didn't open, visit: ${LINK}"
    while :; do
      printf 'Paste code here if prompted > '
      read -r code || exit 1
      if [ "$code" = right ]; then touch "$in"; echo 'Login successful.'; exit 0; fi
      echo 'Invalid code. Please make sure the full code was copied.'
    done;;
  *) exit 1;;
esac
`;
// In place of curl, whatever it is asked for: an installer that takes a moment.
const CURL = `#!/bin/sh
cat <<'END'
echo 'Setting up Claude Code...'
sleep 3
mkdir -p "$HOME/.local/bin"
cp "$HOME/.stand-in/claude" "$HOME/.local/bin/claude"
echo 'Claude Code successfully installed!'
END
`;
const program = (path: string, text: string) => {
  rmSync(path, { force: true });
  writeFileSync(path, text);
  chmodSync(path, 0o755);
};

interface Stage { scene: RemoteScene; page: Page; high(px: number): Promise<void>; home: string; bin: string; again(): Promise<Page>; stop(): Promise<void> }
async function stage(direct: boolean): Promise<Stage> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-ready-')));
  const home = realpathSync(mkdtempSync('/tmp/mrh-'));
  const folder = join(home, 'code', 'atlas');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'README.md'), 'Atlas\n');
  if (!LIVE) {
    mkdirSync(join(home, '.stand-in'));
    program(join(home, '.stand-in', 'claude'), CLAUDE);
    program(join(home, '.stand-in', 'curl'), CURL);
    for (const file of ['.zshrc', '.bashrc', '.profile']) writeFileSync(join(home, file), 'PATH="$HOME/.stand-in:$PATH"\n');
  }
  const undo: (() => Promise<unknown> | void)[] = [() => rmSync(root, { recursive: true, force: true }), () => rmSync(home, { recursive: true, force: true })];
  const stop = async () => {
    for (const step of undo.splice(0).reverse()) await step();
  };
  try {
    const aUserData = join(root, 'a');
    mkdirSync(aUserData);
    const journal = new SideJournal(ENGINE, folder, [{ label: 'Login', value: 'Claude Max account' }, { label: 'Organization', value: 'studio’s' }]);
    journal.turn(REPLY);
    const scene = await startRemoteScene({
      scratch: join(root, 'scene'), aUserData, directPipe: true,
      b: {
        root: '/tmp', name: NAME,
        // the engine a test's machine runs is named, not found: here where an installer puts it
        env: { HOME: home, ZDOTDIR: home, MAWS_E2E_ENGINE_BIN: join(home, '.local', 'bin', 'claude'), DISABLE_AUTOUPDATER: '1', MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: journal.write(root, 'first-chat') },
        prepare: ({ claudeConfigDir }) => {
          writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [folder]: { hasTrustDialogAccepted: true } } }));
        },
      },
    });
    undo.push(() => scene.stop());
    await scene.b.request('session.projects.add', { directory: folder });
    let a: MawsLaunch;
    const launch = async (): Promise<Page> => {
      a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(direct), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept' } });
      await expect.poll(async () => (await entry(a.page, scene))?.state ?? null, { timeout: 60_000, message: `the link to ${NAME} is up\n${scene.b.log().slice(-3000)}` }).toBe('up');
      await showView(a.page, 'Projects');
      return a.page;
    };
    const s: Stage = { scene, page: await launch(), home, bin: join(home, '.local', 'bin', 'claude'), high: (px) => a.app.evaluate(({ BrowserWindow }, px) => BrowserWindow.getAllWindows()[0]!.setContentSize(1200, px), px), again: async () => (await a.cleanup(), (s.page = await launch())), stop };
    undo.push(() => a.cleanup());
    return s;
  } catch (error) {
    await stop();
    throw error;
  }
}
const entry = async (page: Page, scene: RemoteScene): Promise<MachineState | undefined> => value(await invoke(page, 'machines.list', undefined)).machines.find((m) => m.ref === scene.b.ref);
const shown = (page: Page) => page.locator('[data-machine-page]').filter({ visible: true });
const sheet = (page: Page) => page.locator('[data-machine-ready]');
const step = (page: Page, id: 'claude' | 'sign-in' | 'sessions') => sheet(page).locator(`[data-ready-step="${id}"]`);
const terminal = (page: Page) => sheet(page).locator('[data-setup-terminal]');
const seen = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const id = document.querySelector('[data-setup-terminal] [data-terminal-id]')?.getAttribute('data-terminal-id');
    const all = (window as unknown as { __maws_terminals?: { lines(id: string): string[] | null } }).__maws_terminals;
    return id == null ? '' : (all?.lines(id) ?? []).join('');
  });
const shows = (page: Page, text: string | RegExp, timeout = 30_000) => {
  const poll = expect.poll(() => seen(page), { timeout });
  return typeof text === 'string' ? poll.toContain(text) : poll.toMatch(text);
};
/** The setup's own terminals that run on the machine, as it says, under the word they are held by. */
const setups = async (page: Page, scene: RemoteScene): Promise<number> => {
  const { ref } = scene.b;
  const result = await page.evaluate((machine) => window.maws.invoke('pty.listBefore', { chat: localStorage.getItem('maws.machine-setup.word')! } as never, { machine } as never), ref);
  return value<'pty.listBefore'>(result as never).ptys.filter((pty) => pty.alive).length;
};
const at = (page: Page, state: string, timeout = 30_000) => expect(terminal(page)).toHaveAttribute('data-setup-terminal', state, { timeout });
const picture = async (page: Page, name: string) => {
  for (const theme of ['light', 'dark'] as const) {
    value(await invoke(page, 'settings.set', { theme }));
    await page.waitForTimeout(250);
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath(`${name}-${theme}.png`) });
  }
};
/** For a failure to quote: a page that answers nothing holds up no report. */
const soon = (text: Promise<string>): Promise<string> => Promise.race([text, new Promise<string>((done) => setTimeout(done, 5_000, 'no answer from the page'))]).catch((error: unknown) => String(error));
const figure = (description: string) => test.info().annotations.push({ type: 'figure', description });

for (const direct of [false, true]) {
  test(`${NAME} without Claude Code, to a first chat there, ${direct ? 'straight' : 'over the relay'}`, async () => {
    test.setTimeout(600_000);
    const s = await stage(direct);
    const { scene } = s;
    let page = s.page;
    const ways = direct ? [scene.aDirect!, scene.aHub] : [scene.aHub];
    try {
      const began = Date.now();
      await test.step('its page’s press opens the sheet with the line typed, and nothing has run', async () => {
        await sidebarOf(page).locator('[data-machine-row]').click();
        await shown(page).getByRole('button', { name: 'Install Claude Code…' }).first().click();
        await at(page, 'typed');
        await shows(page, 'curl -fsSL https://claude.ai/install.sh | bash');
        await page.waitForTimeout(1_500);
        expect(existsSync(s.bin), 'nothing ran before Return').toBe(false);
        await expect(step(page, 'claude')).toContainText('Press Return in the terminal to run it.');
        await expect(step(page, 'sign-in').getByRole('button', { name: 'Sign in…' })).toBeDisabled();
        await picture(page, '1-install-typed');
        expect(await setups(page, scene), 'one terminal there is the setup’s').toBe(1);
        expect(await page.evaluate(async () => (await navigator.locks.query()).held?.filter(({ name }) => name?.startsWith('maws.machine-setup')).length), 'and this window has it alone').toBe(1);
        await s.high(600); // the lowest a window goes
        await expect(sheet(page).getByRole('button', { name: 'Done' })).toBeInViewport({ ratio: 1 });
        await terminal(page).scrollIntoViewIfNeeded();
        await picture(page, '1b-short-window');
        await s.high(900);
        await terminal(page).locator('textarea').focus();
      });

      await test.step('Return runs it, and the step is done when it has ended', async () => {
        const from = Date.now();
        await page.keyboard.press('Enter'); // the terminal has the keyboard already
        await at(page, 'running');
        await picture(page, '2-installing');
        await expect(step(page, 'claude')).toHaveAttribute('data-state', 'done', { timeout: 240_000 });
        figure(`install, from Return to its step done: ${Date.now() - from} ms`);
        await expect(terminal(page), 'its terminal has gone').toHaveCount(0);
        await expect(step(page, 'sign-in').getByRole('button', { name: 'Sign in…' }), 'the keyboard is at the next step').toBeFocused();
        await expect(step(page, 'claude')).toContainText(/\d+\.\d+\.\d+/);
        await picture(page, '3-installed');
      });

      const code = /Paste code here if prompted/;
      await test.step('the sign-in gives its link and waits for the code there', async () => {
        await step(page, 'sign-in').getByRole('button', { name: 'Sign in…' }).click();
        await at(page, 'typed');
        await page.keyboard.press('Enter');
        await shows(page, code, 60_000);
        await shows(page, LIVE ? /https:\/\/claude\.\S+oauth/ : LINK);
        await picture(page, '4-sign-in');
        await page.keyboard.type('not-a-code');
        await page.keyboard.press('Enter');
        await shows(page, /[Ii]nvalid code|doesn't look like the full code/);
      });

      await test.step('a cut link leaves it there', async () => {
        for (const way of ways) way.cut();
        await expect(sheet(page)).toHaveAttribute('data-machine-ready', 'waiting', { timeout: 90_000 });
        await expect(sheet(page)).toContainText('What you started there goes on meanwhile.');
        await shows(page, code);
        await picture(page, '5-link-cut');
        for (const way of ways) way.restore();
        await expect(step(page, 'sign-in')).toBeVisible({ timeout: 90_000 });
        await shows(page, code);
        await at(page, 'running');
      });

      await test.step('so does the app’s own end: the sheet finds it again', async () => {
        page = await s.again();
        await sidebarOf(page).locator('[data-machine-row]').click();
        await shown(page).getByRole('button', { name: 'Sign in…' }).first().click();
        await at(page, 'running');
        await shows(page, code);
        await step(page, 'sign-in').getByRole('button', { name: 'Stop' }).focus();
        await sheet(page).getByRole('button', { name: 'Done' }).click();
        await expect(sheet(page).getByRole('alert')).toContainText(`Something still runs in the terminal on ${NAME}.`);
        await picture(page, '6-asks-before-it-ends');
        await sheet(page).getByRole('button', { name: 'Keep it open' }).click();
      });

      await test.step('broken off, it says so and what is still missing', async () => {
        await terminal(page).locator('textarea').focus();
        await page.keyboard.press('Control+c');
        await at(page, 'ended');
        await expect(step(page, 'sign-in')).toContainText('It ended without a sign-in.');
        await expect(step(page, 'sign-in')).toHaveAttribute('data-state', 'do');
        await picture(page, '7-broken-off');
      });

      await test.step('signed in, a chat works there', async () => {
        if (LIVE) program(s.bin, CLAUDE); // past here a real account would be needed
        await step(page, 'sign-in').getByRole('button', { name: 'Try again' }).click();
        await at(page, 'typed');
        await page.keyboard.press('Enter');
        await shows(page, code);
        await page.keyboard.type('right');
        await page.keyboard.press('Enter');
        await expect(sheet(page)).toHaveAttribute('data-machine-ready', 'yes', { timeout: 60_000 });
        await expect(sheet(page)).toContainText(`You can work on ${NAME}.`);
        await expect(step(page, 'sessions')).toHaveAttribute('data-state', 'done');
        await picture(page, '8-ready');
      });

      await test.step('sminos’s line stands typed too, and an idle shell closes unasked', async () => {
        scene.sminos.away();
        await expect(step(page, 'sessions')).toHaveAttribute('data-state', 'do', { timeout: 90_000 });
        await step(page, 'sessions').getByRole('button').click();
        await at(page, 'typed');
        await shows(page, /sminos\/bin\/sminos"? setup/);
        await picture(page, '9-sminos');
        await step(page, 'sessions').getByRole('button', { name: 'Close' }).click();
        await expect(terminal(page)).toHaveCount(0);
      });

      await test.step('New chat there, to its first answer', async () => {
        await sheet(page).getByRole('button', { name: 'New chat there' }).click();
        await expect(sheet(page)).toHaveCount(0);
        const main = page.locator('[data-region="main"]');
        await expect(main.getByRole('button', { name: `Machine ${NAME}`, exact: true })).toBeVisible();
        await main.locator('[data-project-row]').getByRole('button', { name: 'Choose a project', exact: true }).click();
        await page.getByRole('dialog', { name: 'Choose a project' }).getByRole('option').filter({ hasText: 'atlas' }).click();
        await main.getByRole('textbox', { name: 'Message' }).click();
        await page.keyboard.type('Is this one ready?');
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await scene.b.request<{ engineSessionId: string | null }[]>('engine.sessions')).some((each) => each.engineSessionId === ENGINE), { timeout: 120_000, message: `${NAME} runs the chat\n${scene.b.log().slice(-3000)}` }).toBe(true);
        await expect(main.locator('[data-transcript-scroller]').getByText(REPLY).first()).toBeVisible({ timeout: 60_000 });
        await expect(page.getByText(`${NAME} starts chats from this Mac in Manual`, { exact: true }), 'its own mode is stricter than a New chat’s').toBeVisible();
        figure(`from its page to the first answer, the steps of this test between included: ${Date.now() - began} ms`);
        await picture(page, '10-first-chat');
      });
      expect(await setups(page, scene), 'no terminal of the setup is left there').toBe(0);
    } catch (error) {
      console.log(`[machine-ready] ${String(error)}\nthe sheet: ${await soon(sheet(page).innerText({ timeout: 2_000 }))}\nits terminal: ${await soon(seen(page))}\nits page: ${await soon(shown(page).innerText({ timeout: 2_000 }))}\n${await soon(entry(page, scene).then((e) => JSON.stringify(e)))}`); // before the cleanup, which can take its time
      console.log(`[machine-ready] the tab: ${await soon(page.locator('[data-region="main"]').innerText({ timeout: 2_000 }))}`);
      await soon(page.screenshot({ path: test.info().outputPath('failed.png') }).then(() => ''));
      throw error;
    } finally {
      for (const { description } of test.info().annotations) console.log(`[machine-ready] ${direct ? 'direct' : 'relay'}: ${description}`);
      await test.info().attach('b-mawsd.log', { body: scene.b.log(), contentType: 'text/plain' });
      await s.stop();
    }
  });
}

// Another machine's MAWS updated, looked at, started and restarted from its page (RW11 H5; docs/doperpowers/specs/
// 2026-12-30-rw11-h5-restart-update-design.md, "Acceptance" 4 to 9): the app, this Mac's own ssh, and a Linux machine with a
// user manager, an sshd and a released build of MAWS one commit older than the app (e2e/support/machine-update.sh makes the
// system and the builds). What happened there is read from its service, its files and its processes; what is said to have
// happened, from the page. The machinery's every branch is src/main/upkeep/'s and src/mawsd/update.test.ts's.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { procStartOf } from '../src/engine-host/supervisor-files';
import { isAlive } from './support/processes';
import { entry, exchange, head, NAME, openChat, openPage, part, picture, question, row, shown, Stage, type Chat, type StageOptions } from './support/machine-restart';
import { appEnv, appRoot, buildOf, GitHub, HOST, link, Machine, newer, PASSWORD, running, RUN, sleep, told, Way, words, type Build } from './support/machine-update';
import { shownTerminal, terminalRows } from './support/remote-page';
import { openSurface } from './support/shell';

test.skip(process.env.MAWS_MACHINE_UPDATE_E2E !== '1', 'runs under pnpm e2e:machine-update, on Linux (e2e/support/machine-update.sh)');

const WELL = `You can work on ${NAME}`;
const UPDATED = `${NAME} is being updated`;
const AT = String.raw`\d+:\d\d\s[AP]M`;
const MB = 1_000_000;
const well = (page: Page) => expect(head(page)).toHaveText(WELL, { timeout: 90_000 });
const press = (page: Page, name: string | RegExp) => shown(page).getByRole('button', { name, exact: typeof name === 'string' });

interface Scene { s: Stage; m: Machine; way: Way; github: GitHub; older: Build; newer: Build }
/** `linked`: over SSH, as a machine of that platform. */
interface Options extends StageOptions { linked?: 'linux' | 'darwin' | null; build?: 'older' | 'newer'; without?: string[] }
async function journey({ linked = 'linux', build = 'older', without, ...options }: Options, play: (scene: Scene) => Promise<void>): Promise<void> {
  const builds = { older: buildOf('older'), newer: buildOf('newer') };
  const m = new Machine();
  const way = new Way();
  way.settings();
  await way.leads('key');
  const github = await GitHub.open();
  let s: Stage | null = null;
  try {
    s = await Stage.start({ appRoot: appRoot(), installed: m.installed(builds[build], without), a: { env: appEnv(), prepare: (userData, scene) => void (linked !== null && link(userData, scene, linked)) }, ...options });
    await play({ s, m, way, github, ...builds });
  } catch (error) {
    console.log(`[machine-update] ${error instanceof Error ? error.message : String(error)}`);
    if (s !== null) {
      console.log(`[machine-update] shown: ${await s.page.locator('body').innerText({ timeout: 2_000 }).catch(() => 'nothing')}\n[machine-update] held: ${JSON.stringify(await entry(s.page, s.scene).catch(() => null))}\n[machine-update] main: ${readFileSync(join(s.root, 'a', 'logs', 'main.log'), 'utf8').slice(-4_000)}\n[machine-update] there: runs ${m.runs()}, ${JSON.stringify(m.lies())}\n${s.b.log().slice(-4_000)}\n[machine-update] its terminals’ part: ${m.log('pty-host')}\n[machine-update] the sshd that asks: ${readFileSync(join(RUN, 'ssh', 'password.log'), 'utf8').slice(-1_500)}\n[machine-update] the keyboard is in ${await s.page.evaluate(() => document.activeElement?.outerHTML.slice(0, 300) ?? 'nothing').catch(() => 'nothing')}`);
      await s.page.screenshot({ path: test.info().outputPath('failed.png') }).catch(() => undefined);
    }
    throw error;
  } finally {
    await s?.stop();
    await m.stop();
    way.close();
    github.close();
  }
}

interface Shell { pid: number; start: string | null }
type Pty = { ptyId: string; pid: number; alive: boolean };
const shells = async (s: Stage): Promise<Shell[]> => (await s.b.request<{ ptys: Pty[] }>('pty.all')).ptys.filter(({ alive }) => alive).map(({ pid }) => ({ pid, start: procStartOf(pid) })).sort((a, b) => a.pid - b.pid);
const drawn = async (page: Page) => {
  const id = await shownTerminal(page);
  await expect.poll(async () => (await terminalRows(page, id)).some((line) => line.trim() !== ''), { timeout: 60_000, message: 'the shell draws its prompt' }).toBe(true);
};
/** A shell in a folder there before any chat, and one in the chat. */
async function openShells(s: Stage, chat: Chat): Promise<Shell[]> {
  const { page } = s;
  await openPage(page);
  await part(page, 'folders').getByRole('button', { name: 'Open atlas' }).click();
  await expect(page.getByText('README.md').first()).toBeVisible({ timeout: 30_000 });
  await openSurface(page, 'Terminal');
  await drawn(page);
  await openChat(page, chat);
  await openSurface(page, 'Terminal');
  await drawn(page);
  await expect.poll(async () => (await shells(s)).length, { timeout: 30_000, message: 'both run' }).toBe(2);
  await openPage(page);
  return shells(s);
}
const same = async (s: Stage, chats: readonly Chat[], before: readonly Shell[]) => {
  await s.sameProcesses(chats);
  for (const { pid, start } of before) expect([isAlive(pid), procStartOf(pid)], `shell ${pid} is the same`).toEqual([true, start]);
};
const ask = async (page: Page) => {
  await press(page, 'Update MAWS…').click();
  await expect(question(page)).toContainText(`Update MAWS on ${NAME}`); // without the mark where it is done there
};
const confirm = (page: Page, act = 'Update MAWS') => question(page).getByRole('button', { name: act, exact: true }).click();

test('an older machine linked over SSH is updated from its page: asked, run, told by its own word, and what ran runs on', async () => {
  test.setTimeout(600_000);
  await journey({}, async ({ s, m, way, github, older, newer: next }) => {
    const { page } = s;
    const chat = await s.chat('Tide tables');
    await openPage(page);
    await well(page);
    await exchange(s, chat);
    const before = await openShells(s, chat);
    const engineHost = s.chatsPart()!;

    await test.step('the offer, and the question with what stops and what goes on by name', async () => {
      await well(page);
      expect(m.runs()).toBe(older.release);
      await expect(newer(page)).toBeVisible();
      await picture(page, 'offer');
      await ask(page);
      await expect(question(page)).toContainText(`From ${older.version} to ${next.version}, the same as on this Mac. It goes over SSH, to ${HOST}.`);
      const [stops, goesOn] = ['Stops', 'Goes on'].map((name) => question(page).getByRole('group', { name }));
      await expect(stops!).toContainText(`Connections to ${NAME} and its forwarded ports drop for a moment.`);
      await expect(goesOn!).toContainText('Tide tables');
      await expect(goesOn!.getByRole('listitem').filter({ hasText: /atlas/ })).toHaveCount(2);
      await picture(page, 'question');
      await question(page).getByRole('button', { name: 'Cancel' }).click();
      expect(way.came, 'nothing went over SSH').toBe(0);
    });

    const starts = m.starts();
    const heard = await words(page);
    const followed = s.scene.sminos.follows();
    await test.step('the run: downloaded, copied, and said by the row and the page', async () => {
      github.heldAt = 20 * MB;
      way.hold(30 * MB);
      await ask(page);
      await confirm(page);
      await expect(question(page)).toHaveCount(0);
      await expect(running(page)).toContainText(`Downloading MAWS ${next.version} to this Mac`, { timeout: 60_000 });
      await picture(page, 'run-downloading');
      github.free();
      await expect(running(page)).toContainText(new RegExp(`Copying MAWS ${next.version} to ${NAME}, [1-9]\\d* of \\d+ MB`), { timeout: 60_000 });
      await expect(running(page).getByRole('button', { name: 'Stop' })).toBeVisible();
      await expect(row(page)).toContainText('being updated');
      await picture(page, 'run-copying');
      expect(m.runs(), 'nothing began there').toBe(older.release);
      way.free();
      const go = await m.slow();
      await expect(running(page)).toContainText('It can’t be taken back now.', { timeout: 60_000 });
      await expect(running(page).getByRole('button', { name: 'Stop' })).toHaveCount(0);
      await picture(page, 'run-acting');
      go();
    });

    await test.step('the machine says it runs the new build, once started', async () => {
      await expect(told(page)).toContainText(new RegExp(`${NAME} runs MAWS ${next.version} now, as you asked at ${AT}.`), { timeout: 180_000 });
      await followed(); // the test's sminos must reconnect before the page can say terminal sessions work
      await well(page);
      await expect(row(page)).toHaveText(NAME);
      expect([m.runs(), m.current(), starts()], 'started once').toEqual([next.release, next.release, 1]);
      expect(m.lies()).toEqual({ releases: [older.release, next.release].sort(), uploads: [] });
      const said = await heard();
      console.log(`[machine-update] the row said ${JSON.stringify(said.row)}, the page ${JSON.stringify(said.head)}`);
      for (const text of [...said.row, ...said.head]) expect(text, 'no surface calls it silent').not.toMatch(/doesn’t answer|Reconnecting/);
      expect(said.row.join()).toContain('being updated');
      expect(said.head).toContain(UPDATED);
      await picture(page, 'done');
    });

    await test.step('the chat and the shells are the same processes, and the chat takes an exchange', async () => {
      await same(s, [chat], before);
      await exchange(s, chat);
      await expect.poll(() => s.chatsPart()?.buildId, { timeout: 120_000, message: 'chats take the new build by themselves' }).not.toBe(engineHost.buildId);
      await same(s, [chat], before);
      await exchange(s, chat);
      await expect(newer(page)).toHaveCount(0);
      await expect(press(page, 'Update MAWS…')).toHaveCount(0);
      await picture(page, 'afterwards');
      await told(page).getByRole('button', { name: 'Dismiss' }).click();
      await expect(told(page)).toHaveCount(0);
    });
    expect(s.a.consoleErrors()).toEqual([]);
  });
});

const runsNow = (version: string) => new RegExp(`${NAME} runs MAWS ${version} now, as you asked at ${AT}\\.`);
/** Updated by its own word, and once. */
const updated = async ({ s, m, newer: next }: Scene, starts: () => number, followed: () => Promise<void>) => {
  await expect(told(s.page)).toContainText(runsNow(next.version), { timeout: 180_000 });
  await followed(); // The new daemon has its own socket. Terminal sessions aren't ready until sminos follows it.
  await well(s.page);
  expect([m.runs(), m.current(), m.lies().uploads, starts()], 'the new build, started once').toEqual([next.release, next.release, [], 1]);
};
const NOT_UPDATED = `MAWS on ${NAME} wasn’t updated, and nothing was changed there.`;
const untouched = ({ m, older }: Scene) => expect([m.runs(), m.current()], 'what ran before runs').toEqual([older.release, older.release]);
const copying = (page: Page) => expect(running(page)).toContainText(/Copying MAWS \S+ to \S+, [1-9]\d* of \d+ MB/, { timeout: 60_000 });
const acting = (page: Page) => expect(running(page)).toContainText('It can’t be taken back now.', { timeout: 60_000 });

test('SSH shows a key this Mac doesn’t know and asks for the password; Return trusts nothing', async () => {
  test.setTimeout(600_000);
  await journey({}, async (scene) => {
    const { s, m, way } = scene;
    const { page } = s;
    const sshAsks = (what: string) => page.locator(`[data-ssh-question="${what}"]`);
    await openPage(page);
    await well(page);
    way.settings({ known: false });
    await way.leads('password');

    await test.step('the key: the focus is on Cancel, and Return cancels', async () => {
      await ask(page);
      await confirm(page);
      await expect(sshAsks('host-key')).toContainText('for the first time?', { timeout: 60_000 });
      await expect(sshAsks('host-key').getByRole('button', { name: 'Cancel' })).toBeFocused();
      await picture(page, 'ssh-key');
      await page.keyboard.press('Enter');
      await expect(sshAsks('host-key')).toHaveCount(0);
      await expect(told(page)).toContainText(NOT_UPDATED);
      await expect(told(page)).toContainText('so nothing was connected.');
      await picture(page, 'refused-key');
      untouched(scene);
    });

    const starts = m.starts();
    const followed = s.scene.sminos.follows();
    await test.step('asked again and trusted: the password, a wrong one first, and the update', async () => {
      await told(page).getByRole('button', { name: 'Update MAWS…' }).click();
      await confirm(page);
      await sshAsks('host-key').getByRole('button', { name: 'Trust and connect' }).click({ timeout: 60_000 });
      const field = sshAsks('password').locator('input');
      await expect(field).toBeFocused({ timeout: 60_000 });
      await picture(page, 'ssh-password');
      await field.fill('not the password');
      await page.keyboard.press('Enter');
      await expect(sshAsks('password')).toContainText('That password wasn’t accepted.', { timeout: 60_000 });
      await field.fill(PASSWORD());
      await page.keyboard.press('Enter');
      await updated(scene, starts, followed);
      expect(readFileSync(join(RUN, 'ssh', 'known'), 'utf8'), 'ssh keeps the key').toContain('ssh-ed25519');
      for (const text of [await page.locator('body').innerText(), readFileSync(join(s.root, 'a', 'logs', 'main.log'), 'utf8')]) expect(text.includes(PASSWORD()), 'the password is nowhere').toBe(false);
    });
  });
});

test('an update that is broken off: stopped, the app gone before and after its last piece, and ended there; told as it is, and begun by nobody but the person', async () => {
  test.setTimeout(900_000);
  await journey({}, async (scene) => {
    const { s, m, way } = scene;
    let { page } = s;
    const chat = await s.chat('Tide tables');
    await openPage(page);
    await well(page);
    await exchange(s, chat);
    const begin = async () => {
      way.hold(25 * MB);
      await ask(page);
      await confirm(page);
      await copying(page);
    };
    /** The app again, on the machine's page; nothing goes to the machine by itself. */
    const again = async (linked = true) => {
      const before = way.came;
      await s.launch(linked);
      ({ page } = s);
      await openPage(page);
      return async () => {
        await sleep(10_000);
        expect(way.came, 'nothing went over SSH by itself').toBe(before);
        await expect(running(page)).toHaveCount(0);
      };
    };
    const cleared = () => expect.poll(() => m.lies().uploads, { timeout: 30_000, message: 'nothing of it lies there' }).toEqual([]);

    await test.step('Stop, while it can be stopped', async () => {
      await begin();
      await running(page).getByRole('button', { name: 'Stop' }).click();
      await expect(told(page)).toContainText(NOT_UPDATED, { timeout: 30_000 });
      await expect(told(page)).toContainText('You stopped it.');
      await picture(page, 'stopped');
      way.free();
      await cleared();
      untouched(scene);
      await expect(row(page)).toHaveText(NAME);
    });

    for (const [how, end] of [['quit', () => s.quit()], ['killed', () => s.killApp()]] as const) {
      await test.step(`the app is ${how} before the last piece of the copy`, async () => {
        await begin();
        await end();
        way.free();
        await cleared();
        untouched(scene);
        const byItself = await again();
        await expect(told(page)).toContainText(new RegExp(`MAWS closed on this Mac before the update you asked for at ${AT} began, so nothing was changed on ${NAME}\\.`), { timeout: 60_000 });
        await well(page);
        await picture(page, `closed-${how}`);
        await byItself();
        untouched(scene);
      });
    }

    await test.step('the installer is ended there in the middle: broken off, and not known', async () => {
      await ask(page);
      await confirm(page);
      const held = await m.slow(); // before it changed anything there
      await acting(page);
      expect(m.installers().map((pid) => process.kill(pid, 'SIGKILL')).length).toBeGreaterThan(0);
      held();
      await expect(told(page)).toContainText(`The update of ${NAME} was broken off.`, { timeout: 60_000 });
      await picture(page, 'broken-off');
      await well(page);
    });

    const starts = m.starts();
    await test.step('asked again, and the app gone after the last piece: the machine does it by itself, and until it says so nobody knows', async () => {
      const followed = s.scene.sminos.follows();
      await ask(page);
      await confirm(page);
      await acting(page);
      await s.killApp();
      s.cut();
      await expect.poll(() => m.runs(), { timeout: 180_000, message: 'it is installed there without this Mac' }).toBe(scene.newer.release);
      const byItself = await again(false);
      await expect(told(page)).toContainText(new RegExp(`Whether the update you asked for at ${AT} happened isn’t known yet: ${NAME} hasn’t said. It may still be going on there until ${AT}\\.`), { timeout: 60_000 });
      await picture(page, 'unknown');
      await byItself();
      s.restore();
      await updated(scene, starts, followed);
      await picture(page, 'done-after-quit');
      await s.sameProcesses([chat]);
      await exchange(s, chat);
    });
  });
});

/** What the page's look found, once it is over. */
const look = async (page: Page, found: string | RegExp) => {
  await press(page, 'Look over SSH…').click();
  await expect(running(page)).toHaveCount(0, { timeout: 120_000 });
  await expect(told(page)).toContainText(found, { timeout: 120_000 });
  await expect(told(page)).toContainText(new RegExp(`Looked at ${AT}\\.`));
};
const silent = async (s: Stage) => {
  await s.linkIs('down');
  await expect(head(s.page)).toHaveText(`${NAME} doesn’t answer`, { timeout: 60_000 });
};
const presses = (page: Page) => told(page).getByRole('button').allTextContents();

test('a silent machine is looked at over SSH: started where it stopped, restarted where it hangs, and told of truly where nothing here helps', async () => {
  test.setTimeout(900_000);
  await journey({ build: 'newer' }, async (scene) => {
    const { s, m, way, newer: build } = scene;
    const { page } = s;
    const chat = await s.chat('Tide tables');
    await openPage(page);
    await well(page);
    await exchange(s, chat);
    const before = await openShells(s, chat);

    await test.step('its service is stopped: the look, and Start', async () => {
      const followed = s.scene.sminos.follows();
      m.ctl('stop', 'mawsd.service');
      await silent(s);
      await expect(shown(page)).toContainText('Looking changes nothing there.');
      await picture(page, 'look-offered');
      const starts = m.starts();
      await look(page, `MAWS isn’t running on ${NAME}.`);
      expect(await presses(page)).toEqual(['Start MAWS', 'Dismiss']);
      expect([m.pid, starts()], 'the look started nothing').toEqual([0, 0]);
      await picture(page, 'found-stopped');
      const again = m.starts();
      const heard = await words(page);
      await told(page).getByRole('button', { name: 'Start MAWS' }).click();
      await expect(told(page)).toContainText(new RegExp(`MAWS on ${NAME} was started, as you asked at ${AT}\\.`), { timeout: 120_000 });
      await followed();
      await well(page);
      console.log(`[machine-update] a start: ${JSON.stringify(await heard())}`);
      expect([m.runs(), again()], 'started once').toEqual([build.release, 1]);
      await picture(page, 'started');
      await same(s, [chat], before);
      await exchange(s, chat);
    });

    await test.step('its service hangs: the look, and Restart, which asks first', async () => {
      const followed = s.scene.sminos.follows();
      const hung = m.pid;
      process.kill(hung, 'SIGSTOP');
      s.cut(); // its silence is known at once so, and it can answer again
      await silent(s);
      s.restore();
      await look(page, `MAWS runs on ${NAME}, but doesn’t answer.`);
      expect(await presses(page)).toEqual(['Restart MAWS…', 'Dismiss']);
      expect(m.pid, 'the look restarted nothing').toBe(hung);
      await picture(page, 'found-hung');
      await told(page).getByRole('button', { name: 'Restart MAWS…' }).click();
      await expect(question(page)).toContainText(`Restart MAWS on ${NAME}?`);
      await expect(question(page).getByRole('group', { name: 'Stops' })).toContainText('Pages agents have open there close.');
      await picture(page, 'question-restart');
      const starts = m.starts();
      const heard = await words(page);
      await confirm(page, 'Restart MAWS');
      await expect(told(page)).toContainText(new RegExp(`MAWS on ${NAME} was restarted, as you asked at ${AT}\\.`), { timeout: 240_000 });
      await followed();
      await well(page);
      console.log(`[machine-update] a restart: ${JSON.stringify(await heard())}`);
      expect([m.runs(), starts(), isAlive(hung)], 'another one, once').toEqual([build.release, 1, false]);
      await picture(page, 'restarted');
      await same(s, [chat], before);
      await exchange(s, chat);
    });

    await test.step('it runs, and the way between is cut: nothing to press', async () => {
      const was = m.pid;
      s.cut();
      await silent(s);
      await look(page, `MAWS runs on ${NAME}. What is in the way is between this Mac and ${NAME}.`);
      expect(await presses(page)).toEqual(['Dismiss']);
      await expect(head(page)).toHaveText(`${NAME} doesn’t answer`);
      await picture(page, 'found-runs');
      expect(m.pid, 'the same one').toBe(was);
    });

    await test.step('SSH doesn’t answer either, or takes no connections', async () => {
      way.close();
      await look(page, `${NAME} is on, but takes no SSH connections. Nothing can be done from here.`);
      expect(await presses(page)).toEqual(['Dismiss']);
      await picture(page, 'found-no-ssh');
      way.settings({ at: '10.9.9.9' });
      await look(page, `${NAME} doesn’t answer over SSH either. Nothing can be done from here.`);
      await picture(page, 'found-ssh-silent');
      way.settings();
    });

    await test.step('another machine is at the address, and one that has only its name', async () => {
      const other = new Machine(join(RUN, 'n'));
      try {
        await other.start();
        other.install(build);
        const was = other.pid;
        await way.leads('another');
        await look(page, `The machine at ${HOST} isn’t ${NAME}. Nothing can be done from here.`);
        expect(await presses(page)).toEqual(['Dismiss']);
        await picture(page, 'found-another');
        expect([other.pid, other.runs()], 'it is left alone').toEqual([was, build.release]);
      } finally {
        await other.stop();
      }
      await way.leads('key');
    });

    await test.step('the way is there again: nothing of what was found is left', async () => {
      s.restore();
      await s.linkIs('up');
      await well(page);
      await expect(told(page)).not.toContainText('Looked at');
      await expect(told(page)).toContainText(new RegExp(`MAWS on ${NAME} was restarted, as you asked at ${AT}\\.`)); // what was done there before stays until it is dismissed
      await told(page).getByRole('button', { name: 'Dismiss' }).click();
      await expect(told(page)).toHaveCount(0);
      await expect(press(page, 'Look over SSH…')).toHaveCount(0);
      await same(s, [chat], before);
      await exchange(s, chat);
    });
  });
});

test('an older machine that is stopped gets the update in place of a start; one that runs behind a cut way is offered it too', async () => {
  test.setTimeout(600_000);
  await journey({}, async (scene) => {
    const { s, m, older, newer: next } = scene;
    const { page } = s;
    const chat = await s.chat('Tide tables');
    await openPage(page);
    await well(page);
    s.cut();
    await silent(s);
    await look(page, `MAWS runs on ${NAME}. What is in the way is between this Mac and ${NAME}, and an update doesn’t change that. The version there, ${older.version}, is older than this Mac’s.`);
    expect(await presses(page)).toEqual(['Update MAWS…', 'Dismiss']);
    await picture(page, 'found-older-runs');
    m.ctl('stop', 'mawsd.service');
    s.restore();
    await silent(s);
    await look(page, `MAWS isn’t running on ${NAME}. The version there, ${older.version}, is older than this Mac’s.`);
    expect(await presses(page)).toEqual(['Update MAWS…', 'Dismiss']);
    await picture(page, 'found-older-stopped');
    const starts = m.starts();
    const heard = await words(page);
    const followed = s.scene.sminos.follows();
    await told(page).getByRole('button', { name: 'Update MAWS…' }).click();
    await expect(question(page)).toContainText(`From ${older.version} to ${next.version}`);
    await picture(page, 'question-older-stopped');
    await confirm(page);
    await expect(running(page)).toBeVisible();
    await expect(head(page)).toHaveText(UPDATED);
    await picture(page, 'run-of-a-silent-one');
    await updated(scene, starts, followed);
    console.log(`[machine-update] a stopped one updated: ${JSON.stringify(await heard())}`);
    await s.sameProcesses([chat]);
    await exchange(s, chat);
  });
});

test('a Linux machine this Mac has no link to is updated in a terminal there, with the line typed', async () => {
  test.setTimeout(600_000);
  await journey({ linked: null }, async (scene) => {
    const { s, m, github, older, newer: next } = scene;
    const { page } = s;
    const chat = await s.chat('Tide tables');
    await openPage(page);
    await well(page);
    await exchange(s, chat);
    const sheet = page.locator('[data-update-there]');
    const says = sheet.locator('p[role="status"]');

    await test.step('the question, and the terminal with the line, which runs nothing by itself', async () => {
      await ask(page);
      await expect(question(page)).toContainText(`From ${older.version} to ${next.version}, the same as on this Mac. It is done in a terminal on ${NAME}: MAWS types the line, and you press Return to run it.`);
      await picture(page, 'terminal-question');
      await question(page).getByRole('button', { name: 'Open a terminal there' }).click();
      await expect(says).toHaveText('Press Return in the terminal to run it.', { timeout: 60_000 });
      await picture(page, 'terminal-typed');
      await sleep(3_000);
      expect(github.asked, 'nothing was run').toEqual([]);
    });

    const starts = m.starts();
    const heard = await words(page);
    await says.evaluate((at) => {
      const list: string[] = ((window as unknown as { __says: string[] }).__says = []);
      new MutationObserver(() => {
        const text = document.querySelector('[data-update-there] p[role="status"]')?.textContent ?? '';
        if (text !== '' && list.at(-1) !== text) list.push(text);
      }).observe(at.ownerDocument.body, { subtree: true, childList: true, characterData: true });
    });
    const followed = s.scene.sminos.follows();
    await test.step('Return runs it; the sheet goes through the silence it makes, and says what the machine says', async () => {
      github.heldAt = 20 * MB;
      await sheet.locator('.xterm').first().click();
      await page.keyboard.press('Enter');
      await expect(says).toHaveText(`Running on ${NAME}`, { timeout: 30_000 });
      await expect.poll(() => github.asked.some((url) => url.endsWith('.tar.gz')), { timeout: 60_000 }).toBe(true);
      await picture(page, 'terminal-running');
      expect(m.runs()).toBe(older.release);
      s.cut(); // the restart's own silence can be over before anybody reads of it: this one lasts
      github.free();
      await expect(says).toContainText(`${NAME} isn’t connected just now, as happens while MAWS restarts there. What you started goes on meanwhile.`, { timeout: 120_000 });
      await picture(page, 'terminal-away');
      await expect.poll(() => m.runs(), { timeout: 120_000, message: 'what was run goes on without the connection' }).toBe(next.release);
      s.restore();
      await expect(sheet).toHaveAttribute('data-update-there', 'done', { timeout: 120_000 });
      await expect(says).toHaveText(`${NAME} runs MAWS ${next.version} now.`);
      await picture(page, 'terminal-done');
      console.log(`[machine-update] the sheet said ${JSON.stringify(await page.evaluate(() => (window as unknown as { __says: string[] }).__says))}, behind it ${JSON.stringify(await heard())}`);
      expect([m.runs(), m.current(), starts()], 'started once').toEqual([next.release, next.release, 1]);
      // The new build can answer while the installer is still running. Closing then asks before ending it.
      await expect(sheet.locator('[data-setup-terminal]')).toHaveCount(0);
      await sheet.getByRole('button', { name: 'Done' }).click();
      await expect(sheet).toHaveCount(0);
      await followed();
      await well(page);
      await expect.poll(async () => (await shells(s)).length, { timeout: 30_000, message: 'its terminal is ended' }).toBe(0);
      await expect(newer(page)).toHaveCount(0);
      await s.sameProcesses([chat]);
      await exchange(s, chat);
    });
  });
});

test('where no terminal can be opened there, the line is given to run by hand, and the page says what came of it', async () => {
  test.setTimeout(600_000);
  await journey({ linked: null, without: ['rl2.folder-terminals'] }, async ({ s, m, older, newer: next }) => {
    const { page } = s;
    await openPage(page);
    await well(page);
    await ask(page);
    await expect(question(page)).toContainText(`To update it, run this in a terminal on ${NAME}:`);
    const line = (await question(page).locator('code').textContent())!;
    expect(line).toBe(`curl -fsSL https://raw.githubusercontent.com/SSFSKIM/MAWS/${next.sha}/scripts/install-mawsd.sh | sh -s -- ${next.sha} ${next.committedAt.slice(0, 10)} update`);
    await picture(page, 'line');
    await question(page).getByRole('button', { name: 'Close' }).last().click();
    expect(m.runs()).toBe(older.release);
    m.speaks();
    const followed = s.scene.sminos.follows();
    const ran = await m.types(line);
    expect([ran.code, m.runs()], ran.said).toEqual([0, next.release]);
    await s.linkIs('up');
    await followed();
    await well(page);
    await expect(newer(page)).toHaveCount(0, { timeout: 60_000 });
    await expect(part(page, 'versions')).toContainText(next.version);
    await picture(page, 'line-done');
  });
});

test('no room there: refused before the copy and in the middle of it, with what ran running on', async () => {
  test.setTimeout(600_000);
  await journey({}, async (scene) => {
    const { s, m, way } = scene;
    const { page } = s;
    await openPage(page);
    await well(page);
    const was = m.pid;
    const refused = async (name: string) => {
      await expect(told(page)).toContainText(NOT_UPDATED, { timeout: 120_000 });
      await expect(told(page)).toContainText(new RegExp(`${NAME} is too full for it: it needs \\d+ MB free in your home folder there. Free some, then try again.`));
      await picture(page, name);
      expect(m.pid, 'the same one').toBe(was);
      untouched(scene);
      await expect.poll(() => m.lies().uploads).toEqual([]);
    };
    await test.step('before it', async () => {
      const free = m.fill(200 * MB);
      await ask(page);
      await confirm(page);
      await refused('no-room');
      free();
    });
    await test.step('in the middle', async () => {
      way.hold(25 * MB);
      await told(page).getByRole('button', { name: 'Update MAWS…' }).click();
      await confirm(page);
      await copying(page);
      const free = m.fill(60 * MB);
      way.free();
      await refused('no-room-in-the-middle');
      free();
    });
    await test.step('with room it is updated', async () => {
      const starts = m.starts();
      const followed = s.scene.sminos.follows();
      await told(page).getByRole('button', { name: 'Update MAWS…' }).click();
      await confirm(page);
      await updated(scene, starts, followed);
    });
  });
});

const restartChats = (page: Page) => press(page, /^Restart chats/);
test('a restart of chats during an update, and an update while a restart of chats waits', async () => {
  test.setTimeout(900_000);
  await journey({}, async (scene) => {
    const { s, m, way, newer: next } = scene;
    const { page } = s;
    const chat = await s.chat('Tide tables');
    const busy = await s.chat('Harbour map', true);
    await openPage(page);
    await well(page);
    await exchange(s, chat);

    await test.step('chats are restarted while the copy goes on', async () => {
      await s.closeLedger(chat);
      way.hold(25 * MB);
      await press(page, 'Update MAWS…').click();
      await confirm(page);
      await copying(page);
      await picture(page, 'both-offered');
      await restartChats(page).click();
      await confirm(page, 'Restart chats');
      await expect.poll(() => s.chatsParts.length, { timeout: 60_000, message: 'handed over once' }).toBe(2);
      await s.sameProcesses([chat, busy]);
      await expect(running(page), 'the update goes on').toBeVisible();
      await expect(restartChats(page)).toHaveCount(0, { timeout: 60_000 });
      await picture(page, 'both-restarted');
      await running(page).getByRole('button', { name: 'Stop' }).click();
      await expect(told(page)).toContainText('You stopped it.', { timeout: 30_000 });
      way.free();
      await told(page).getByRole('button', { name: 'Dismiss' }).click();
      await well(page);
      await exchange(s, chat);
    });

    await test.step('it waits for a tool, and MAWS there is updated meanwhile', async () => {
      await s.closeLedger(chat);
      const done = await s.tool(busy);
      await restartChats(page).click();
      await confirm(page, 'Restart chats');
      await expect(shown(page)).toContainText(new RegExp(`You asked to restart chats at ${AT}\\.`));
      const [starts, followed] = [m.starts(), s.scene.sminos.follows()];
      await press(page, 'Update MAWS…').click();
      await picture(page, 'question-while-a-restart-waits');
      await confirm(page);
      await expect(told(page)).toContainText(runsNow(next.version), { timeout: 180_000 });
      expect([m.runs(), starts()]).toEqual([next.release, 1]);
      await picture(page, 'updated-while-a-restart-waited');
      console.log(`[machine-update] after both: ${await shown(page).innerText()}`);
      await s.sameProcesses([chat, busy]);
      await done().catch(() => undefined); // the attached app went with that `mawsd`
      await followed();
      await well(page);
      await s.sameProcesses([chat, busy]);
      await exchange(s, chat);
      await picture(page, 'both-over');
    });
  });
});

test('an older machine that is a Mac is told of in words, with no button', async () => {
  test.setTimeout(300_000);
  // a MAWS from before a machine speaks of itself: what it is is known by the link alone
  await journey({ linked: 'darwin', without: ['rl2.machine-says', 'rl2.machine-restart'] }, async ({ s, m, older }) => {
    const { page } = s;
    await openPage(page);
    await s.linkIs('up');
    await expect(shown(page)).toContainText(`MAWS on ${NAME} is updated at ${NAME}: install the newer MAWS there and open it.`, { timeout: 60_000 });
    await expect(press(page, 'Update MAWS…')).toHaveCount(0);
    await expect(shown(page).locator('code').filter({ hasText: 'curl' })).toHaveCount(0);
    await picture(page, 'words-mac');
    expect(m.runs()).toBe(older.release);
  });
});

test('an older machine that hasn’t said what it is: the question has the words for a Mac and the line for Linux, and nothing that begins it', async () => {
  test.setTimeout(300_000);
  await journey({ linked: null, without: ['rl2.machine-says', 'rl2.machine-restart'] }, async ({ s, m, older }) => {
    const { page } = s;
    await openPage(page);
    await s.linkIs('up');
    await expect(newer(page)).toBeVisible({ timeout: 60_000 });
    await expect(shown(page).locator('code').filter({ hasText: 'curl' }), 'no line without what running it stops').toHaveCount(0);
    await press(page, 'Update MAWS…').click();
    await expect(question(page)).toContainText(`MAWS on ${NAME} is updated at ${NAME}. If it is a Mac, install the newer MAWS there and open it. If it runs Linux, run this there:`);
    await expect(question(page).getByRole('group', { name: 'Stops' })).toContainText('What this stops isn’t known.');
    await expect(question(page).locator('code').filter({ hasText: 'curl' })).toHaveCount(1);
    for (const name of ['Update MAWS', 'Open a terminal there']) await expect(question(page).getByRole('button', { name, exact: true })).toHaveCount(0);
    await picture(page, 'question-unsaid');
    expect(m.runs()).toBe(older.release);
  });
});

test('an older machine that can’t say what stops is updated all the same, and the question says so', async () => {
  test.setTimeout(600_000);
  await journey({ without: ['rl2.machine-says', 'rl2.machine-restart'] }, async (scene) => {
    const { s, m } = scene;
    const { page } = s;
    const chat = await s.chat('Tide tables');
    await openPage(page);
    await s.linkIs('up');
    await ask(page);
    await expect(question(page).getByRole('group', { name: 'Stops' })).toContainText('What this stops isn’t known.');
    await picture(page, 'question-not-known');
    m.speaks();
    const starts = m.starts();
    await confirm(page);
    await expect(told(page)).toContainText(runsNow(scene.newer.version), { timeout: 180_000 });
    expect([m.runs(), starts()]).toEqual([scene.newer.release, 1]);
    await s.sameProcesses([chat]);
  });
});

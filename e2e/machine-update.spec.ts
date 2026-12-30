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
import { appEnv, appRoot, buildOf, GitHub, HOST, link, Machine, newer, running, told, Way, words, type Build } from './support/machine-update';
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
interface Options extends StageOptions { linked?: boolean; build?: 'older' | 'newer' }
async function journey({ linked = true, build = 'older', ...options }: Options, play: (scene: Scene) => Promise<void>): Promise<void> {
  const builds = { older: buildOf('older'), newer: buildOf('newer') };
  const m = new Machine();
  const way = new Way();
  way.settings();
  await way.leads('key');
  const github = await GitHub.open();
  let s: Stage | null = null;
  try {
    s = await Stage.start({ appRoot: appRoot(), installed: m.installed(builds[build]), a: { env: appEnv(), prepare: (userData, scene) => void (linked && link(userData, scene)) }, ...options });
    await play({ s, m, way, github, ...builds });
  } catch (error) {
    console.log(`[machine-update] ${error instanceof Error ? error.message : String(error)}`);
    if (s !== null) {
      console.log(`[machine-update] shown: ${await s.page.locator('body').innerText({ timeout: 2_000 }).catch(() => 'nothing')}\n[machine-update] held: ${JSON.stringify(await entry(s.page, s.scene).catch(() => null))}\n[machine-update] main: ${readFileSync(join(s.root, 'a', 'logs', 'main.log'), 'utf8').slice(-4_000)}\n[machine-update] there: runs ${m.runs()}, ${JSON.stringify(m.lies())}\n${s.b.log().slice(-4_000)}`);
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
  await expect(question(page)).toContainText(`Update MAWS on ${NAME}?`);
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
      await expect(running(page)).toContainText('It can’t be taken back now.', { timeout: 60_000 });
      await expect(running(page).getByRole('button', { name: 'Stop' })).toHaveCount(0);
      await picture(page, 'run-acting');
    });

    await test.step('the machine says it runs the new build, once started', async () => {
      await expect(told(page)).toContainText(new RegExp(`${NAME} runs MAWS ${next.version} now, as you asked at ${AT}.`), { timeout: 180_000 });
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
      await followed();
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
